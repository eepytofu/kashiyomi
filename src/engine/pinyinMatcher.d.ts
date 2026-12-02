declare module "pinyin-pro/dist/esm/common/segmentit/index.mjs" {
  export type Match = {
    zh: string;
    pinyin: string;
    probability: number;
    length: number;
    priority: number;
    index: number;
    pos?: string;
  };

  export const acTree: {
    match(text: string, surname: string, chars?: string[]): Match[];
  };
}
