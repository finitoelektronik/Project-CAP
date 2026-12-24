"""Extract scan-resi records from the CAP monthly scanner workbook.

Pemakaian: import_online_shop_scans.py <sumber.xlsx> <hasil.json> [nama berkas asli] [tahun per bulan]
Tahun per bulan berbentuk JSON {"11": 2026} dan hanya dipakai bila tahun tidak tertulis di nama sheet atau berkas.
"""
import datetime
import json
import re
import sys

import openpyxl

MONTHS = {
    1: ("januari", "january"),
    2: ("februari", "february", "pebruari"),
    3: ("maret", "march", "mrt"),
    4: ("april",),
    5: ("mei", "may"),
    6: ("juni", "june"),
    7: ("juli", "july"),
    8: ("agustus", "august", "agt", "ags"),
    9: ("september",),
    10: ("oktober", "october"),
    11: ("november", "nopember"),
    12: ("desember", "december"),
}
MONTH_LABELS = {month: names[0].capitalize() for month, names in MONTHS.items()}
TRACKING_PATTERN = re.compile(r"(?:SPXID|SPXIID|PPXID|PXID|PXIID|SPXDD|JY)[A-Z0-9]+|\b\d{8,}\b", re.IGNORECASE)
YEAR = r"(?<!\d)20\d{2}(?!\d)"


def month_number(word):
    """Nama bulan penuh atau singkatannya (okt, oktbr, sept, agt); 0 bila bukan nama bulan."""
    if len(word) < 3:
        return 0
    for month, names in MONTHS.items():
        for name in names:
            letters = iter(name)
            if word == name or (word[:3] == name[:3] and all(letter in letters for letter in word)):
                return month
    return 0


def file_year(file_name, month):
    """Tahun dari nama berkas bila jelas berlaku untuk bulan itu; None bila tidak."""
    name = re.sub(r"\.xlsx$", "", str(file_name).strip().lower())
    # "DES 2026 - JAN 2027": tahun yang langsung mengikuti nama bulan paling kuat.
    adjacent = {int(year) for word, year in re.findall(rf"([a-z]+)[\W_]*({YEAR})", name) if month_number(word) == month}
    if adjacent:
        return adjacent.pop() if len(adjacent) == 1 else None
    years = {int(year) for year in re.findall(YEAR, name)}
    if len(years) != 1:
        return None
    months = [number for number in map(month_number, re.findall(r"[a-z]+", name)) if number]
    if months and not months[0] <= month <= months[-1]:
        return None
    return years.pop()


def scan_date(sheet_name, file_name, given_years):
    """Hasil: (tanggal, alasan dilewati, bulan yang tahunnya perlu ditanyakan)."""
    name = str(sheet_name).strip().lower()
    # Satu sheet tanpa tanggal pada berkas Oktober 2026 sudah dipastikan berisi scan 17 Oktober.
    if name == "sheet15" and re.search(r"okt[a-z]*[\W_]*2026(?!\d)", str(file_name).lower()):
        return "2026-10-17", "", 0
    match = re.match(r"(\d{1,2})[\W_]*([a-z]+)(.*)$", name, re.DOTALL)
    month = month_number(match.group(2)) if match else 0
    if not month:
        return "", "Nama sheet bukan tanggal dan bulan", 0
    day, rest = int(match.group(1)), match.group(3)
    if any(month_number(word) for word in re.findall(r"\d{1,2}[\W_]*([a-z]+)", rest)):
        return "", "Nama sheet memuat lebih dari satu tanggal", 0
    years = {int(year) for year in re.findall(YEAR, rest)}
    short_year = re.match(r"[\s.'/-]*([2-9]\d)(?!\d)", rest)
    if len(years) > 1 or (not years and re.search(r"\d{3,}", rest)):
        return "", "Tahun pada nama sheet tidak valid", 0
    if years:
        year = years.pop()
    elif short_year:
        year = 2000 + int(short_year.group(1))
    else:
        year = file_year(file_name, month) or given_years.get(month)
    try:
        # Tanpa tahun, periksa dengan tahun kabisat agar 29 Februari tidak ditolak terlalu dini.
        date = datetime.date(year or 2024, month, day)
    except ValueError:
        return "", f"Tanggal {day} {MONTH_LABELS[month]}{f' {year}' if year else ''} tidak valid", 0
    return (date.isoformat(), "", 0) if year else ("", "", month)


def tracking_numbers(sheet):
    for row in sheet.iter_rows(values_only=True):
        for value in row:
            if value is not None:
                for number in TRACKING_PATTERN.findall(str(value).upper()):
                    if len(number) >= 8:
                        yield number


def main():
    source_path, output_path = sys.argv[1:3]
    # Pemanggil lama tanpa nama berkas hanya mengenal berkas Oktober 2026.
    file_name = sys.argv[3] if len(sys.argv) > 3 else "OKTOBER 2026"
    given_years = {int(month): int(year) for month, year in json.loads(sys.argv[4] if len(sys.argv) > 4 else "{}").items()}
    workbook = openpyxl.load_workbook(source_path, read_only=True, data_only=True)
    records, sheets, skipped, unknown = {}, [], [], {}
    for sheet in workbook.worksheets:
        date, reason, month = scan_date(sheet.title, file_name, given_years)
        numbers = list(tracking_numbers(sheet))
        if month:
            unknown.setdefault(month, []).append(sheet.title)
            continue
        if not date:
            skipped.append({"sheet": sheet.title, "reason": reason, "count": len(set(numbers))})
            continue
        sheets.append(sheet.title)
        for number in numbers:
            current = records.get(number)
            if not current or date < current["scan_date"]:
                records[number] = {"tracking_number": number, "scan_date": date, "source_sheet": sheet.title}
    year_required = [{"month": month, "label": MONTH_LABELS[month], "sheets": unknown[month]} for month in sorted(unknown)]
    result = {
        # Selama ada tahun yang belum jelas, tidak ada resi yang diserahkan untuk disimpan.
        "records": [] if year_required else list(records.values()),
        "sheets": sheets,
        "skipped": skipped,
        "year_required": year_required,
    }
    with open(output_path, "w", encoding="utf-8") as output:
        json.dump(result, output, ensure_ascii=False)


if __name__ == "__main__":
    main()
