
import type { ReactNode } from "react";

interface RichTextProps {
  text?: string | null;
}

function isBoldToken(token: string): boolean {
  return (
    (token.startsWith("**") && token.endsWith("**") && token.length > 4) ||
    (token.startsWith("''") && token.endsWith("''") && token.length > 4)
  );
}

function stripToken(text: string): string {
  if (text.startsWith("**") && text.endsWith("**")) {
    return text.slice(2, -2);
  }
  if (text.startsWith("''") && text.endsWith("''")) {
    return text.slice(2, -2);
  }
  return text;
}

function renderInline(text: string): ReactNode[] {
  const tokens = text.split(/(\*\*[\s\S]+?\*\*|''[\s\S]+?'')/g);
  return tokens.map((token, index) => {
    if (isBoldToken(token)) {
      return <strong key={`${token}-${index}`}>{stripToken(token)}</strong>;
    }
    return <span key={`${token}-${index}`}>{token}</span>;
  });
}

export default function RichText({ text }: RichTextProps) {
  const value = typeof text === "string" ? text : "";
  if (!value) return null;

  const paragraphs = value.split(/\n{2,}/g);
  return (
    <span>
      {paragraphs.map((paragraph, paragraphIndex) => (
        <span key={paragraphIndex}>
          {paragraphIndex > 0 && <br />}
          {paragraph.split(/\n/g).map((line, lineIndex) => (
            <span key={`${paragraphIndex}-${lineIndex}`}>
              {lineIndex > 0 && <br />}
              {renderInline(line)}
            </span>
          ))}
        </span>
      ))}
    </span>
  );
}
