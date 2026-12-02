// Lyric files usually open with credit lines (作詞: …, 编曲：…, Vocal: …).
// They are not lyrics: annotating them adds noise and translating them wastes
// a request, so they are detected and left alone.

import { hasKana } from "./kana.ts";

/**
 * Labels are compared with spacing and interpuncts removed, so that 作 词 and
 * 作词, or "Special Thanks" and "special thanks", are the same label.
 */
function normalizeLabel(label: string): string {
  return label.replace(/[\s·・]/gu, "").toLowerCase();
}

/** The pieces credit labels are built from, not the labels themselves. */
const ROLE_MORPHEMES = new Set([
  // Chinese, one character: the productive pieces. 声 alone covers 女声/男声/
  // 童声/和声/人声, which is six table entries the old list needed separately.
  "词", "詞", "曲", "编", "編", "写", "寫", "唱", "声", "聲", "音", "作", "填",
  "谱", "譜", "制", "製", "演", "奏", "混", "录", "錄", "调", "調", "校", "教",
  "绘", "繪", "画", "畫", "著", "效", "轨", "軌", "字", "鼓", "笛", "琴", "胡",
  "钢", "鋼",
  // Modifiers that specify a role rather than name one. They never stand alone
  // as a label: at the 2/3 threshold 女 or 主 on its own leaves a two-character
  // label at 0.50 and it stays a lyric.
  "主", "女", "男", "童", "合", "伴", "领", "領", "独", "獨", "配", "原",
  "和", "翻", "改", "特", "总", "總", "副",
  "人声", "人聲",
  // Chinese, multi-character: no usable decomposition, or the parts are too
  // weak. 子 in 笛子 and 室 in 录音室 are not roles in any other label.
  "笛子", "吉他", "贝斯", "貝斯", "琵琶", "古筝", "古箏", "二胡", "唢呐", "尺八",
  // 民谣 qualifies an instrument (民谣吉他) rather than naming one. It is here
  // and not with the single-character modifiers because at two characters it
  // would reach 1.00 alone, and those are chosen to stay under the threshold.
  "民谣", "民謠",
  "古琴", "扬琴", "提琴", "弦乐", "弦樂", "键盘", "鍵盤", "乐器", "樂器", "乐队",
  "樂隊", "单簧管", "萨克斯", "打击乐", "合成器", "工作室",
  "母带", "母帶", "后期", "後期", "分轨", "缩混", "縮混", "插画", "插畫", "插图",
  "插圖", "美工", "视频", "視頻", "动画", "動畫", "影像", "海报", "海報", "封面",
  "设计", "設計", "视觉", "視覺", "摄影", "攝影", "题字", "題字",
  "出品", "监制", "監製", "统筹", "統籌", "策划", "策劃", "企划", "企劃", "宣传",
  "宣傳", "发行", "發行", "推广", "推廣", "营销", "營銷", "经纪", "經紀", "艺人",
  "藝人", "运营", "運營", "商务", "商務", "厂牌", "廠牌", "平台", "单位", "單位",
  "团队", "團隊", "顾问", "顧問",
  "鸣谢", "鳴謝", "感谢", "感謝", "协力", "協力", "助理", "文案", "编辑", "編輯",
  "监督", "監督", "念白", "旁白", "声优", "聲優", "别", "別", "谢", "謝",
  "歌手", "表演者", "演唱者", "演奏者",
  // Japanese. Katakana roles do not decompose at all.
  "訳", "唄", "歌", "ボーカル", "ヴォーカル", "コーラス", "ミックス", "マスタリング",
  "レコーディング", "イラスト", "映像", "編集", "楽曲", "企画", "調声",
  // English. Kept as whole words: a morpheme cut does nothing here, and the
  // cover ratio counts characters, so "by" and "special" have to be listed for
  // "composed by" and "special thanks" to reach the threshold.
  "lyrics", "lyric", "composer", "composed", "arranger", "arrangement",
  "arranged", "vocal", "vocals", "vocalist", "singer", "artist", "music",
  "written", "writer", "producer", "produced", "production", "mix", "mixing",
  "mixed", "mastering", "master", "recording", "record", "illustration",
  "illust", "movie", "video", "guitar", "bass", "drums", "drum", "piano",
  "keyboard", "strings", "string", "chorus", "tuning", "encoding", "special",
  "thanks", "translation", "translated", "original", "song", "engineer",
  "engineering", "percussion", "programming", "programing", "by", "pv", "sp",
  "op", "mv",
].map(normalizeLabel));

// Review 2026-11-13 (markers and bigrams in cjk.ts already done):
// - Productive one-character roles (词, 曲, 作, 唱, …) match a one-character
//   label at 1.00 by design — NetEase uploads write 词： and 曲：.
// - Modifiers (和, 女, 主, 原, 翻, …) also reach 1.00 alone. The comment
//   above only explains the two-character case (女声 is 1.00, 女X with a
//   non-role X is 0.50). A one-character 和： or 钢： would classify as a
//   credit. Left as-is: no captured false-positive lyric, and IDEAS parks
//   mid-song credits until one exists. 情歌： is 1/2 and stays a lyric.
// - 歌 is both a Japanese role and everyday Chinese. Same 2/3 threshold
//   protects 情歌 / 一首歌-shaped labels the way 給 was dropped from the
//   marker set; do not drop 歌, because 作詞/歌： is a real credit.
// - English short words (by, op, mv, pv, sp, mix) match alone. Observed
//   credits need them; a lyric 'By: the river' would be a false hit — same
//   park as above.

/** How much of a label is accounted for by role morphemes, 0 to 1. */
function roleCoverRatio(label: string): number {
  const chars = [...label];
  if (chars.length === 0) return 0;
  const best: number[] = new Array(chars.length + 1).fill(0);
  for (let start = 0; start < chars.length; start++) {
    if (best[start]! > best[start + 1]!) best[start + 1] = best[start]!;
    for (let end = start + 1; end <= chars.length; end++) {
      if (!ROLE_MORPHEMES.has(chars.slice(start, end).join(""))) continue;
      const covered = best[start]! + (end - start);
      if (covered > best[end]!) best[end] = covered;
    }
  }
  return best[chars.length]! / chars.length;
}

/**
 * True when the character at `index` sits inside a role morpheme. 他 is a
 * pronoun, which is why it marks a sentence, but it is also the second half of
 * 吉他: without this, every guitar credit fails the shape test.
 */
function insideRoleMorpheme(chars: readonly string[], index: number): boolean {
  for (let start = 0; start <= index; start++) {
    for (let end = index + 1; end <= chars.length; end++) {
      if (ROLE_MORPHEMES.has(chars.slice(start, end).join(""))) return true;
    }
  }
  return false;
}

/**
 * Two thirds, taken from 录音室 (录音 + 室). High on purpose: a missed label is still caught by the
 * credit run, but a wrong match drops a sung line.
 */
const ROLE_COVER_MIN = 2 / 3;

// Only a cheap prefilter; every part still has to be a known role. Loose enough for "Lyrics &
// Music & Arrangement:".
const CREDIT_LINE =
  /^\s*(?:\d{1,3}\s*[.．、)]\s*)?([\p{L}\p{N}][\p{L}\p{N}\s&/・·,，、-]{0,40}?)\s*[:：]\s*(\S.*)$/u;

/**
 * True when the line is a production credit rather than a lyric. Requires a
 * recognized label, so a lyric that happens to contain a colon is not lost.
 */
export function isCreditLine(line: string): boolean {
  const match = CREDIT_LINE.exec(line);
  if (!match) return false;
  // The capture group starts with [\p{L}\p{N}] and normalizeLabel only strips
  // spaces and interpuncts, so the label is never empty here.
  const label = normalizeLabel(match[1] ?? "");
  // A label may list several roles at once: 词/曲, 编曲/和声编写, Lyrics & Music.
  // Each side has to stand on its own, so that 作词/张三 — a role beside a name,
  // which is a lyric-side slash — is not accepted because half of it matched.
  const parts = label.split(/[&/,，、]/u);
  return parts.every((part) => roleCoverRatio(part) >= ROLE_COVER_MIN);
}

/**
 * True when the line is a rights notice rather than a lyric — 未经许可不得使用,
 * 本歌曲版权由…享有, 版权所有 侵权必究.
 */
export function isCopyrightNotice(line: string): boolean {
  return RIGHTS_NOTICE.test(line.trim());
}

// Match boilerplate, not the mere presence of words like 版权 or 许可.
const RIGHTS_NOTICE = /^[（(\[【]?(?:版[权權]所有|侵[权權]必究|保留一切[权權]利|本(?:歌曲|作品)(?:的)?版[权權](?:由|归|歸)|未[经經](?:(?:著作[权權]人|版[权權]方|[权權]利人)\s*)?(?:[许許]可|授[权權])[，,、\s]*(?:不得|禁止|[请請]勿))/u;

const EMPTY_SINGERS = new Set<string>();
const SECTION_LABEL = /^(?:intro|outro|verse|chorus|pre[- ]?chorus|bridge|refrain|instrumental|hook|solo|合|合唱|男女合|男|女|男声|女声|主歌|副歌|间奏|間奏)(?:\s*[0-9]+)?$/iu;
const VOCAL_CREDIT = /^(?:演唱|歌唱|[领領]唱|主唱|vocals?|vocalist|singer)\s*[:：]\s*(.+)$/iu;

export function isPartMarkerLine(line: string, singers: ReadonlySet<string> = EMPTY_SINGERS): boolean {
  const bracketed = line.trim().match(/^(?:【([^】]+)】|〖([^〗]+)〗|\[([^\]]+)\]|（([^）]+)）|\(([^)]+)\))$/u);
  const label = bracketed?.slice(1).find(Boolean)?.trim();
  if (!label) return false;
  return SECTION_LABEL.test(label) || singers.has(normalizeLabel(label)) || isCreditLine(label);
}

export function creditedSingers(lines: readonly { text: string }[]): Set<string> {
  const names = new Set<string>();
  for (const { text } of lines) {
    const value = VOCAL_CREDIT.exec(text.trim())?.[1];
    if (!value) continue;
    for (const name of value.split(/[、,，/&＋+]/u)) {
      names.add(normalizeLabel(name));
      // A singer label may use just the Latin suffix of a mixed-script name.
      const suffix = /\p{Script=Han}([a-z0-9_-]+)$/iu.exec(name.trim())?.[1];
      if (suffix) names.add(suffix.toLowerCase());
    }
  }
  return names;
}

export function isCreditAnchor(line: string): boolean {
  // A bare instrument or role character can also start a sung sentence.
  return isCreditLine(line) && !/^\s*(?:\d{1,3}\s*[.．、)]\s*)?(?![词詞曲编編])\p{Script=Han}\s*[:：]/u.test(line);
}

/**
 * True when a line is *shaped* like a credit — a short label, then a colon,
 * then a value — without requiring the label to be a role we know.
 */
export function hasCreditShape(line: string): boolean {
  const match = CREDIT_LINE.exec(line);
  if (!match) return false;
  const label = match[1] ?? "";
  if (hasKana(label)) return false;
  const normalized = normalizeLabel(label);
  const chars = [...normalized];
  for (let i = 0; i < chars.length; i++) {
    if (SENTENCE_CHARS.has(chars[i]!) && !insideRoleMorpheme(chars, i)) return false;
  }
  return normalized.length <= CREDIT_SHAPE_MAX_LABEL;
}

/** "masteringengineer" is 17, and real roles do not run much past that. */
const CREDIT_SHAPE_MAX_LABEL = 20;

/**
 * A role label is a noun phrase, so a "label" with one of these is a lyric that has a colon
 * (答案是：我不知道). Keep it small and free of characters from real roles (和声, 制作人).
 */
const SENTENCE_CHARS = new Set([..."是不我你他她們们的了吗嗎呢吧很麼么怎"]);
// Reviewed 2026-11-13: kept small and free of role characters (no 和, 作,
// 人). 您/咱/谁/着/过 were considered; adding them would only matter for
// hasCreditShape (isCreditLine still needs a known role) and no captured
// lyric has been dropped for the lack of them. Leave the set as evidence.
