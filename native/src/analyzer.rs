//! Sudachi tokenizer lifecycle and line analysis.
//!
//! Candidate dictionaries are built by the dictionary transaction worker while
//! the current analyzer keeps serving. The final swap takes the write lock only
//! after the candidate has been proven loadable.

use std::path::PathBuf;
use std::sync::{OnceLock, RwLock};

use serde::Serialize;
use sudachi::analysis::mlist::MorphemeList;
use sudachi::analysis::stateful_tokenizer::StatefulTokenizer;
use sudachi::analysis::Mode;
use sudachi::config::Config;
use sudachi::dic::dictionary::JapaneseDictionary;

use crate::pos;
use crate::text::utf16_len;

enum State {
    Uninitialized,
    Loading,
    Ready(Box<JapaneseDictionary>),
    Failed(String),
}

pub enum StateView {
    Uninitialized,
    Loading,
    Ready,
    Failed(String),
}

pub enum AnalyzeError {
    NotReady,
    Tokenize(String),
}

/// Token shape shared with the TypeScript side. Offsets are UTF-16 code units
/// into the analyzed line, matching JS string indexing.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Token {
    pub surface: String,
    pub start: usize,
    pub end: usize,
    pub reading_kana: String,
    pub part_of_speech: &'static str,
    pub morphology_features: Vec<&'static str>,
    pub base_form: String,
    pub conjugation_type: String,
    pub conjugation_form: String,
    pub oov: bool,
    pub raw_pos: Vec<String>,
}

fn state_cell() -> &'static RwLock<State> {
    static STATE: OnceLock<RwLock<State>> = OnceLock::new();
    STATE.get_or_init(|| RwLock::new(State::Uninitialized))
}

pub fn state() -> StateView {
    match &*state_cell().read().expect("analyzer state lock") {
        State::Uninitialized => StateView::Uninitialized,
        State::Loading => StateView::Loading,
        State::Ready(_) => StateView::Ready,
        State::Failed(message) => StateView::Failed(message.clone()),
    }
}

/// Mark initial recovery as loading without hiding a dictionary already serving.
pub fn mark_loading() {
    let mut guard = state_cell().write().expect("analyzer state lock");
    if !matches!(&*guard, State::Ready(_)) {
        *guard = State::Loading;
    }
}

pub fn mark_failed(message: String) {
    let mut guard = state_cell().write().expect("analyzer state lock");
    if !matches!(&*guard, State::Ready(_)) {
        *guard = State::Failed(message);
    }
}

/// Build a candidate while the current dictionary remains available.
pub fn load_candidate(
    dict_path: &str,
    resource_dir: &str,
) -> Result<Box<JapaneseDictionary>, String> {
    load_dictionary(dict_path, resource_dir).map(Box::new)
}

/// Atomically replace the serving dictionary after the candidate loaded.
/// Readers hold the read lock for tokenization, so this write waits until no
/// analysis still maps the old file. Once it returns, the old file can be
/// deleted on Windows without racing outstanding analysis.
pub fn activate(candidate: Box<JapaneseDictionary>) {
    *state_cell().write().expect("analyzer state lock") = State::Ready(candidate);
}

pub fn deactivate() {
    *state_cell().write().expect("analyzer state lock") = State::Uninitialized;
}

fn load_dictionary(dict_path: &str, resource_dir: &str) -> Result<JapaneseDictionary, String> {
    let config = build_config(dict_path, resource_dir)?;
    JapaneseDictionary::from_cfg(&config).map_err(|e| format!("dictionary load: {e}"))
}

fn build_config(dict_path: &str, resource_dir: &str) -> Result<Config, String> {
    let resource_dir = PathBuf::from(resource_dir);
    // Keep the plugin's shipped configuration independent of Sudachi's defaults.
    Config::new(
        Some(resource_dir.join("sudachi.json")),
        Some(resource_dir),
        Some(PathBuf::from(dict_path)),
    )
    .map_err(|e| format!("sudachi config: {e}"))
}

pub fn analyze_lines(lines: &[String]) -> Result<Vec<Vec<Token>>, AnalyzeError> {
    let guard = state_cell().read().expect("analyzer state lock");
    let State::Ready(dictionary) = &*guard else {
        return Err(AnalyzeError::NotReady);
    };
    let dictionary = dictionary.as_ref();
    let mut tokenizer = StatefulTokenizer::new(dictionary, Mode::C);
    let mut morphemes = MorphemeList::empty(dictionary);
    // One pathological line (too long, tokenizer error) must not take the
    // whole batch down; it just gets no tokens, and the frontend leaves that
    // line unannotated.
    Ok(lines
        .iter()
        .map(|line| analyze_line(&mut tokenizer, &mut morphemes, line).unwrap_or_default())
        .collect())
}

fn analyze_line(
    tokenizer: &mut StatefulTokenizer<&JapaneseDictionary>,
    morphemes: &mut MorphemeList<&JapaneseDictionary>,
    line: &str,
) -> Result<Vec<Token>, AnalyzeError> {
    if line.is_empty() {
        return Ok(Vec::new());
    }
    tokenizer.reset().push_str(line);
    tokenizer
        .do_tokenize()
        .and_then(|()| morphemes.collect_results(tokenizer))
        .map_err(|e| AnalyzeError::Tokenize(format!("tokenize: {e}")))?;

    let mut tokens = Vec::with_capacity(morphemes.len());
    // Morphemes come back in source order; convert byte offsets to UTF-16
    // incrementally so each gap is scanned once.
    let mut prev_byte = 0usize;
    let mut prev_utf16 = 0usize;
    for morpheme in morphemes.iter() {
        let begin_byte = morpheme.begin();
        let end_byte = morpheme.end();
        if begin_byte < prev_byte || end_byte < begin_byte || end_byte > line.len() {
            return Err(AnalyzeError::Tokenize(format!(
                "morpheme range out of order: {begin_byte}..{end_byte}"
            )));
        }
        let start = prev_utf16 + utf16_len(&line[prev_byte..begin_byte]);
        let end = start + utf16_len(&line[begin_byte..end_byte]);
        prev_byte = end_byte;
        prev_utf16 = end;

        let raw_pos: Vec<String> = morpheme.part_of_speech().to_vec();
        let (part_of_speech, morphology_features) = pos::map_pos(&raw_pos);
        let oov = morpheme.is_oov();
        let surface = morpheme.surface().to_string();
        // An OOV "reading" is just the surface echoed back, and the dictionary
        // gives punctuation and Latin runs literal readings such as キゴウ for
        // parentheses. Report those as unknown so the frontend abstains.
        let reading = morpheme.reading_form();
        let reading_kana = if oov || !has_cjk(&surface) || !is_kana_only(reading) {
            String::new()
        } else {
            reading.to_string()
        };

        tokens.push(Token {
            start,
            end,
            reading_kana,
            part_of_speech,
            morphology_features,
            base_form: morpheme.dictionary_form().to_string(),
            conjugation_type: raw_pos.get(4).cloned().unwrap_or_default(),
            conjugation_form: raw_pos.get(5).cloned().unwrap_or_default(),
            oov,
            raw_pos,
            surface,
        });
    }
    Ok(tokens)
}

fn has_cjk(text: &str) -> bool {
    text.chars().any(|c| {
        matches!(c,
            '\u{3005}' | '\u{3006}' // 々 〆
            | '\u{3041}'..='\u{3096}' // hiragana
            | '\u{30A1}'..='\u{30FA}' // katakana
            | '\u{30FC}' // prolonged sound mark
            | '\u{3400}'..='\u{9FFF}' // Han
            | '\u{F900}'..='\u{FAFF}' // Han compatibility
        )
    }) || text.chars().any(|c| matches!(c as u32, 0x20000..=0x2FFFF))
}

fn is_kana_only(text: &str) -> bool {
    !text.is_empty()
        && text.chars().all(|c| {
            matches!(c,
                '\u{3041}'..='\u{3096}' // hiragana
                | '\u{30A1}'..='\u{30FA}' // katakana
                | '\u{30FC}' // prolonged sound mark
                | '\u{309D}' | '\u{309E}' | '\u{30FD}' | '\u{30FE}' // iteration marks
            )
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn config_comes_from_the_shipped_resource_directory() {
        let nonce = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("kashiyomi-analyzer-config-{nonce}"));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(
            dir.join("sudachi.json"),
            r#"{"characterDefinitionFile":"shipped-char.def"}"#,
        )
        .unwrap();
        let resources = dir.to_string_lossy().into_owned();

        let config = build_config("unused.dic", &resources).unwrap();
        assert_eq!(
            config.character_definition_file,
            PathBuf::from("shipped-char.def")
        );

        std::fs::remove_file(dir.join("sudachi.json")).unwrap();
        assert!(build_config("unused.dic", &resources).is_err());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    /// Requires assets/dict/system_core.dic (npm run fetch-dict).
    /// Run with: cargo test -- --ignored
    #[test]
    #[ignore]
    fn smoke_real_dictionary() {
        let root = env!("CARGO_MANIFEST_DIR");
        let dict = format!("{root}/../assets/dict/system_core.dic");
        let resources = format!("{root}/../assets/sudachi");
        assert!(
            std::path::Path::new(&dict).exists(),
            "dictionary missing: {dict}"
        );

        let candidate = load_candidate(&dict, &resources).expect("dictionary load failed");
        activate(candidate);

        let line = "灯篭の灯に照らされてゆく".to_string();
        let lines = analyze_lines(&[line.clone(), "x".repeat(70_000), line.clone()])
            .unwrap_or_else(|_| panic!("analyze failed"));
        assert!(lines[1].is_empty());
        let tokens = &lines[2];
        assert_eq!(
            serde_json::to_value(&lines[0]).unwrap(),
            serde_json::to_value(tokens).unwrap()
        );
        assert!(!tokens.is_empty());

        // Tokens must exactly tile the line in UTF-16 space.
        let mut cursor = 0usize;
        let mut reconstructed = String::new();
        for token in tokens {
            assert_eq!(token.start, cursor, "gap before {}", token.surface);
            assert!(token.end > token.start);
            cursor = token.end;
            reconstructed.push_str(&token.surface);
        }
        assert_eq!(reconstructed, line);
        assert_eq!(cursor, utf16_len(&line));

        let readings: Vec<&str> = tokens.iter().map(|t| t.reading_kana.as_str()).collect();
        let joined = readings.join("|");
        assert!(
            joined.contains("トウロウ"),
            "灯篭 reading missing: {joined}"
        );
        assert!(joined.contains("テラ"), "照らさ reading missing: {joined}");

        // The particles must be POS-tagged so romaji can special-case them.
        let particle_count = tokens
            .iter()
            .filter(|t| t.part_of_speech == "particle")
            .count();
        assert!(
            particle_count >= 2,
            "expected の and に as particles: {joined}"
        );
    }
}
