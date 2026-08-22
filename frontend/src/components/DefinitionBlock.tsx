import type { Sense } from "@/lib/api";

interface DefinitionBlockProps {
  senses: Sense[] | null;
  definitionCn: string | null;
  /** 最多渲染前 N 条词义（默认全部） */
  sliceTo?: number;
  /** 无释义时的兜底文案；null 则不渲染任何内容 */
  fallback?: string | null;
}

export function DefinitionBlock({
  senses,
  definitionCn,
  sliceTo,
  fallback,
}: DefinitionBlockProps) {
  if (senses && senses.length > 0) {
    return (
      <>
        {senses.slice(0, sliceTo ?? undefined).map((sense, i) => (
          <p key={i} className="text-base leading-relaxed text-foreground/90">
            <span className="mr-1.5 font-mono text-xs italic text-muted-foreground">
              {sense.pos}
            </span>
            {sense.meanings.join("；")}
          </p>
        ))}
      </>
    );
  }
  if (definitionCn) {
    return <p className="text-base leading-relaxed text-foreground/90">{definitionCn}</p>;
  }
  if (fallback != null) {
    return <p className="text-sm text-muted-foreground">{fallback}</p>;
  }
  return null;
}