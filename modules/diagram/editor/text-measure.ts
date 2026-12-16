import { isBlankText, textBoxSize, textDimension, textLineHeight, type TextMeasure } from "../geometry/text-layout";

export function withFinalTextLine(label: string) {
  return !label || /[\r\n]$/.test(label) ? label + "\u200b" : label;
}

export const measureEditorText: TextMeasure = (label, fontSize, maxWidth) => {
  if (typeof document === "undefined") return textBoxSize(label, fontSize, maxWidth);

  const sample = document.createElement("span");
  sample.className = "diagram-text-content";
  sample.textContent = withFinalTextLine(label);
  Object.assign(sample.style, {
    position: "fixed",
    visibility: "hidden",
    pointerEvents: "none",
    width: maxWidth === undefined ? "max-content" : `${maxWidth}px`,
    height: "auto",
    fontSize: `${fontSize}px`,
    lineHeight: String(textLineHeight),
  });
  document.body.append(sample);
  try {
    const { width, height } = sample.getBoundingClientRect();
    return {
      width: maxWidth ?? textDimension(Math.max(width, isBlankText(label) ? fontSize * 0.5 : 0)),
      height: textDimension(height),
    };
  } finally {
    sample.remove();
  }
};
