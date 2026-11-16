import type React from 'react';

declare module 'react-native-markdown-display' {
  export interface ASTNode {
    key: string;
    type: string;
    content?: string;
    markup?: string;
    index?: number;
    attributes?: Record<string, any>;
    children?: ASTNode[];
  }

  export type RenderRule = (
    node: ASTNode,
    children: React.ReactNode[],
    parent: ASTNode[],
    styles: Record<string, any>,
    extra?: any,
  ) => React.ReactNode;

  export interface MarkdownProps {
    children: string;
    rules?: Record<string, RenderRule>;
    style?: Record<string, any>;
    mergeStyle?: boolean;
    markdownit?: any;
    onLinkPress?: (url: string) => boolean;
  }

  export function parser<T>(source: string, render: (nodes: ASTNode[]) => T, markdownit: MarkdownIt): T;

  export class MarkdownIt {
    constructor(options?: Record<string, any>);
    parse(source: string, env: object): unknown[];
  }

  const Markdown: React.ComponentType<MarkdownProps>;
  export default Markdown;
}
