export function toCsvLine(values) {
  return values.map(escape).join(",") + "\n";
}

function escape(value) {
  const text = String(value ?? "");
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}
