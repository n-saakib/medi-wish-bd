# ImportSheet.java

Format-neutral sheet read from a CSV or XLSX file: rows of `Cell` values and the matching 1-based sheet row numbers (kept across skipped blank rows). A `Cell` is text, a formula flag or an error flag; `MISSING` is an absent cell and `blank()` is true for a missing cell and for null, empty or whitespace-only text.
