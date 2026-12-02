declare module "opencc-js/from/cn" {
  import type { DictGroup } from "opencc-js/core";
  const groups: readonly DictGroup[];
  export default groups;
}

declare module "opencc-js/to/jp" {
  import type { DictGroup } from "opencc-js/core";
  const groups: readonly DictGroup[];
  export default groups;
}

declare module "opencc-js/dict/*" {
  const dictionary: string;
  export default dictionary;
}
