import { Plugin } from "@utils/types";

const AUTHOR = 1425095870399123662n;

export const isMochicordPlugin = (plugin: Plugin) => plugin.authors.some(author => author.id === AUTHOR);
