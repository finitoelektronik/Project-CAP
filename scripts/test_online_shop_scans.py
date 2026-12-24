"""Uji pengenalan tanggal impor scan resi. Jalankan: python scripts/test_online_shop_scans.py"""
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

import openpyxl

from import_online_shop_scans import scan_date

SCRIPT = Path(__file__).with_name("import_online_shop_scans.py")


def date(sheet, file_name="", years=None):
    return scan_date(sheet, file_name, years or {})[0]


class ScanDateTest(unittest.TestCase):
    def test_month_names(self):
        names = ["jan januari", "feb februari pebruari", "mar maret mrt", "apr april", "mei", "jun juni", "jul juli",
                 "agu agt ags agustus", "sep sept september", "okt oktbr oktober", "nov novbr nopember november", "des desember"]
        for month, words in enumerate(names, 1):
            for word in words.split():
                for sheet in (f"5 {word}", f"05{word.upper()}", f"5-{word}_2", f"5 {word} (2)"):
                    self.assertEqual(date(sheet, "SCAN 2026.xlsx"), f"2026-{month:02d}-05", sheet)

    def test_not_a_date(self):
        for sheet in ("Sheet1", "rekap", "5 marketing", "5 data", "5-6 nov", "32"):
            self.assertIn("bukan tanggal", scan_date(sheet, "NOV 2026.xlsx", {})[1], sheet)
        self.assertIn("lebih dari satu", scan_date("30 nov - 1 des", "2026.xlsx", {})[1])

    def test_year_from_sheet_wins(self):
        self.assertEqual(date("5 nov 2025", "NOVEMBER 2026.xlsx"), "2025-11-05")
        self.assertEqual(date("5 nov 25", "NOVEMBER 2026.xlsx"), "2025-11-05")
        self.assertIn("Tahun", scan_date("5 nov 2206", "NOVEMBER 2026.xlsx", {})[1])

    def test_year_from_file(self):
        self.assertEqual(date("5 nov", "SCAN_NOVEMBER_2026.xlsx"), "2026-11-05")
        self.assertEqual(date("5 nov", "OKT-DES 2026.xlsx"), "2026-11-05")
        self.assertEqual(date("31 des", "DES 2026 - JAN 2027.xlsx"), "2026-12-31")
        self.assertEqual(date("1 jan", "DES 2026 - JAN 2027.xlsx"), "2027-01-01")

    def test_unclear_year_is_asked(self):
        for sheet, name in (("5 nov", "SCAN NOVEMBER.xlsx"), ("31 des", "JANUARI 2027.xlsx"), ("5 nov", "scan 2025 2026.xlsx"),
                            ("31 des", "DES-JAN 2027.xlsx"), ("5 nov", "20261105.xlsx"), ("29 feb", "scan.xlsx")):
            self.assertEqual(scan_date(sheet, name, {})[0], "", (sheet, name))
            self.assertTrue(scan_date(sheet, name, {})[2], (sheet, name))
        self.assertEqual(date("5 nov", "scan.xlsx", {11: 2025}), "2025-11-05")

    def test_invalid_dates(self):
        for sheet in ("31 nov", "0 okt", "32 okt", "30 feb", "29 feb"):
            self.assertIn("tidak valid", scan_date(sheet, "2026.xlsx", {})[1], sheet)
        self.assertIn("tidak valid", scan_date("31 nov", "scan.xlsx", {})[1])
        self.assertEqual(date("29 feb", "2028.xlsx"), "2028-02-29")

    def test_sheet15_only_for_october_2026(self):
        self.assertEqual(date("Sheet15", "OKTOBER 2026 SCAN.xlsx"), "2026-10-17")
        self.assertEqual(date("Sheet15", "NOVEMBER 2026 SCAN.xlsx"), "")

    def test_workbook(self):
        with tempfile.TemporaryDirectory() as folder:
            source, output = Path(folder, "a.xlsx"), Path(folder, "a.json")
            workbook = openpyxl.Workbook()
            workbook.active.title = "Rekap"
            workbook.active.append(["SPXID00000000001A"])
            for title, number in (("2 des", "SPXID00000000002A"), ("1 des", "SPXID00000000002A"), ("31 nov", "JY1234567890")):
                workbook.create_sheet(title).append([number])
            workbook.save(source)

            def run(*args):
                subprocess.run([sys.executable, str(SCRIPT), str(source), str(output), *args], check=True)
                return json.loads(output.read_text(encoding="utf-8"))

            result = run("DESEMBER 2026.xlsx")
            self.assertEqual(result["records"], [{"tracking_number": "SPXID00000000002A", "scan_date": "2026-12-01", "source_sheet": "1 des"}])
            self.assertEqual([(item["sheet"], item["count"]) for item in result["skipped"]], [("Rekap", 1), ("31 nov", 1)])
            unclear = run("scan.xlsx")
            self.assertEqual(unclear["records"], [])
            self.assertEqual(unclear["year_required"], [{"month": 12, "label": "Desember", "sheets": ["2 des", "1 des"]}])
            self.assertEqual(run("scan.xlsx", '{"12": 2025}')["records"][0]["scan_date"], "2025-12-01")


if __name__ == "__main__":
    unittest.main()
