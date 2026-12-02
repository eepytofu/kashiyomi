//! Map Sudachi's top-level part of speech to the categories used by the engine.

pub fn map_pos(top: &str) -> &'static str {
    match top {
        "名詞" => "noun",
        "代名詞" => "pronoun",
        "動詞" => "verb",
        "助動詞" => "auxiliaryVerb",
        "助詞" => "particle",
        "接尾辞" => "suffix",
        _ => "other",
    }
}

#[cfg(test)]
mod tests {
    use super::map_pos;

    #[test]
    fn maps_the_categories_used_by_the_engine() {
        assert_eq!(map_pos("代名詞"), "pronoun");
        assert_eq!(map_pos("動詞"), "verb");
        assert_eq!(map_pos("助動詞"), "auxiliaryVerb");
        assert_eq!(map_pos("助詞"), "particle");
        assert_eq!(map_pos("接尾辞"), "suffix");
        assert_eq!(map_pos("形容詞"), "other");
    }
}
