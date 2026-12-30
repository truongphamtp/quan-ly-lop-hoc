import { useState } from "react";
import { joinCode, splitCode, type CodeParts } from "../core/subjects";
import { Field } from "./kit";

const parse = (code: string): CodeParts => splitCode(code) ?? { code: code.trim(), number: "", section: "" };

/**
 * Mã môn, số hiệu và lớp: "IB404SA" là môn IB 404, lớp SA. Dán cả cụm vào ô đầu thì tự tách.
 * `lazy`: chỉ báo thay đổi khi rời ô, để mỗi lần sửa là một bước hoàn tác.
 */
export function CodeFields({ value, onChange, lazy }: { value: string; onChange: (code: string) => void; lazy?: boolean }) {
  const [parts, setParts] = useState(() => parse(value));
  const [seen, setSeen] = useState(value);
  if (value !== seen) {
    setSeen(value);
    if (value !== joinCode(parts)) setParts(parse(value));
  }
  const send = (p: CodeParts) => {
    if (joinCode(p) !== value) onChange(joinCode(p));
  };
  const put = (p: CodeParts, now = !lazy) => {
    setParts(p);
    if (now) send(p);
  };
  const input = (k: keyof CodeParts, label: string, placeholder: string) => (
    <Field label={label}>
      <input
        aria-label={label}
        value={parts[k]}
        placeholder={placeholder}
        autoCapitalize="characters"
        inputMode={k === "number" ? "numeric" : undefined}
        onChange={(e) => put({ ...parts, [k]: k === "number" ? e.target.value.replace(/\D/g, "") : e.target.value.toUpperCase() })}
        onPaste={(e) => {
          const all = splitCode(e.clipboardData.getData("text"));
          if (!all) return;
          e.preventDefault();
          put({ ...all, section: all.section || parts.section });
        }}
        onBlur={() => {
          // Gõ liền "IB404SA" vào ô mã môn thì tách khi rời ô.
          const all = k === "code" ? splitCode(parts.code) : null;
          put(all ? { ...all, number: all.number || parts.number, section: all.section || parts.section } : parts, true);
        }}
        onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }}
      />
    </Field>
  );
  return <div className="code3">{input("code", "Mã môn", "IB")}{input("number", "Số hiệu", "404")}{input("section", "Lớp", "SA")}</div>;
}
