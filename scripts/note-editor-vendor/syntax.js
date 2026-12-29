import { parser, GFM } from "@lezer/markdown";
const markdown = parser.configure(GFM);
export const parse = source => markdown.parse(source).topNode;
