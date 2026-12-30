import { formatTerm, parseTerm, schoolYear, SEMESTERS, termLabel, yearChoices, type Semester, type Term } from "../core/term";
import { Field } from "./kit";

/** Hai ô chọn học kỳ và năm học. */
export function TermFields({ value, onChange }: { value: Term; onChange: (t: Term) => void }) {
  const year = value.year || schoolYear();
  return (
    <>
      <Field label="Học kỳ">
        <select value={value.semester} onChange={(e) => onChange({ semester: e.target.value as Semester, year })}>
          {!value.semester && <option value="">Chọn học kỳ…</option>}
          {SEMESTERS.map(([k, name]) => <option key={k} value={k}>{name}</option>)}
        </select>
      </Field>
      <Field label="Năm học">
        <select value={year} onChange={(e) => onChange({ semester: value.semester, year: e.target.value })}>
          {yearChoices(new Date(), year).map((y) => <option key={y} value={y}>{y}</option>)}
        </select>
      </Field>
    </>
  );
}

export function TermPicker({ term, onChange }: { term: string; onChange: (term: string) => void }) {
  const t = parseTerm(term);
  return (
    <>
      <TermFields value={t} onChange={(x) => onChange(formatTerm(x))} />
      {term.trim() && !(t.semester && t.year) && <small>Lớp đang ghi “{termLabel(term)}”. Chọn lại học kỳ và năm học để xếp đúng nhóm.</small>}
    </>
  );
}
