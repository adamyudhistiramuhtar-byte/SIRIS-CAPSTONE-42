#!/usr/bin/env python3
"""Pemeriksaan repository-only; tidak menjalankan atau meluluskan tes aplikasi."""

import argparse
import json
import re
import subprocess
import sys
from pathlib import Path
from urllib.parse import unquote, urlsplit


ROOT = Path(__file__).resolve().parents[1]
SKIP_DIRS = {
    ".git", ".codex", ".agents", ".claude", ".cursor", ".aws", ".ssh", ".idea", ".vscode",
    "node_modules", "dist", "build", "coverage", ".vite", ".cache",
    "__pycache__", "storage", "uploads", "raw", "private", "staging",
    "import-staging", "backups", "dumps", "logs", "tmp", "temp",
    "playwright-report", "test-results", "local-artifacts", "release-evidence",
}
PRIVATE_SUFFIXES = {
    ".pem", ".key", ".p12", ".pfx", ".keystore", ".dump", ".backup",
    ".sqlite", ".sqlite3", ".csv", ".tsv", ".xls", ".xlsx", ".xlsm",
    ".pdf", ".doc", ".docx", ".png", ".jpg", ".jpeg", ".webp", ".mp4",
    ".zip", ".tar", ".gz", ".log", ".tmp", ".pyc", ".pyo",
}
PREFLIGHT_SOURCES = {
    "database/preflight/evidence_audit.sql",
    "database/preflight/import_integrity.sql",
    "database/preflight/inbound_lifecycle.sql",
    "database/preflight/inventory_reconciliation.sql",
}
PATTERNS = {
    "private-key": re.compile(r"-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----"),
    "github-token": re.compile(r"\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,})"),
    "aws-access-key": re.compile(r"\b(?:AKIA|ASIA)[A-Z0-9]{16}\b"),
    "credential-url": re.compile(r"(?i)(?:postgres(?:ql)?|mysql|https?)://[^\s<>/:]+:[^\s<>/@]+@"),
}
LOCAL_ONLY_PATHS = {
    ("docs", "mitra"),
    ("siris_paket_demo_uji",),
    ("screenshots",),
    (".github", "agents"),
    (".github", "instructions"),
    (".github", "prompts"),
}


def private_path(path):
    """Default-deny untuk berkas yang memerlukan review tambahan sebelum tracking."""
    if any(part in SKIP_DIRS for part in path.parts):
        return True
    parts = tuple(part.lower() for part in path.parts)
    if any(parts[:len(prefix)] == prefix for prefix in LOCAL_ONLY_PATHS):
        return True
    name = path.name.lower()
    if (name == ".env" or name.startswith(".env.")) and name not in {".env.example", ".env.template"}:
        return True
    if name in {"agents.md", "claude.md", "gemini.md", "copilot-instructions.md", "credential.md",
                ".npmrc", ".netrc", ".ds_store", "thumbs.db"}:
        return True
    if name.endswith(".prompt.md") or name.startswith("siris_improvement_backend_first_phase_prompts"):
        return True
    if path.suffix.lower() in PRIVATE_SUFFIXES:
        return True
    if path.suffix.lower() == ".sql" and path.as_posix() not in PREFLIGHT_SOURCES and path.parts[:2] not in {
        ("database", "migrations"), ("database", "seeds"),
    }:
        return True
    return False


def collect(mode):
    options = ["--cached"] if mode == "tracked" else ["--cached", "--others", "--exclude-standard"]
    result = subprocess.run(
        ["git", "ls-files", "-z", *options], cwd=ROOT, capture_output=True, check=False,
    )
    if result.returncode:
        raise ValueError("Git index tidak tersedia; pemeriksaan repository tidak dijalankan.")
    files = set(Path(p) for p in result.stdout.decode().split("\0") if p)
    if mode == "tracked":
        return files, 0
    # Candidate memuat berkas non-ignored yang masih ada. Pertahankan symlink
    # untuk ditolak oleh pemeriksaan, termasuk jika targetnya tidak tersedia.
    present = {path for path in files if (ROOT / path).is_symlink() or (ROOT / path).exists()}
    return present, len(files - present)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    modes = parser.add_mutually_exclusive_group(required=True)
    modes.add_argument("--workspace", action="store_true")
    modes.add_argument("--tracked", action="store_true")
    args = parser.parse_args()
    mode = "tracked" if args.tracked else "workspace"
    errors, notices = [], []
    try:
        files, excluded = collect(mode)
        manifest = json.loads((ROOT / ".github/publish-candidates.json").read_text())
    except (OSError, ValueError) as exc:
        print("BLOCKED: " + str(exc))
        return 2

    names = {p.as_posix() for p in files}
    required = set(manifest["files"])
    missing = sorted(required - names)
    if missing:
        errors.append("Kandidat publish yang belum tersedia/tracked: " + ", ".join(missing))
    local_only = set(manifest["local_only_link_targets"])
    if local_only & names:
        errors.append("Arsip lokal masuk candidate/tracked set: " + ", ".join(sorted(local_only & names)))
    if manifest.get("target_origin") != "https://github.com/adamyudhistiramuhtar-byte/SIRIS-CAPSTONE-42.git":
        errors.append("Target origin kandidat tidak sesuai repositori Capstone 42.")

    doc_ids = sorted(p.name[:2] for p in files if p.parent == Path("development-docs") and re.match(r"\d{2}_.*\.md$", p.name))
    if doc_ids != [f"{i:02d}" for i in range(19)]:
        errors.append("Dokumen DOC-00–DOC-18 harus tersedia tepat sekali.")
    checked = 0
    for relative in sorted(files):
        full = ROOT / relative
        if private_path(relative):
            errors.append("Path berisiko masuk set pemeriksaan: " + relative.as_posix())
            continue
        if not full.exists() and not full.is_symlink():
            errors.append("Path tracked hilang di working tree: " + relative.as_posix())
            continue
        if full.is_symlink() or not full.resolve().is_relative_to(ROOT):
            errors.append("Symlink/path di luar root tidak dipublikasikan: " + relative.as_posix())
            continue
        try:
            data = full.read_text(encoding="utf-8")
        except (OSError, UnicodeDecodeError):
            errors.append("Berkas nonteks/tidak terbaca perlu review: " + relative.as_posix())
            continue
        checked += 1
        for label, pattern in PATTERNS.items():
            for match in pattern.finditer(data):
                line = data[:match.start()].count("\n") + 1
                errors.append(f"Pola {label}: {relative}:{line}; nilai tidak dicetak.")
        if relative.name in {".env.example", ".env.template", "env.staging.example"}:
            for line in data.splitlines():
                if line and not line.startswith("#") and "=" in line:
                    key, value = line.split("=", 1)
                    if re.search(r"SECRET|TOKEN|PASSWORD|DATABASE(?:_MIGRATION)?_URL", key) and value.strip():
                        errors.append("Template environment berisi nilai sensitif: " + relative.as_posix())
        if relative.suffix == ".json":
            try:
                json.loads(data)
            except ValueError:
                errors.append("JSON tidak valid: " + relative.as_posix())
        if relative.suffix != ".md":
            continue
        # Fenced code may contain illustrative paths; only real Markdown links are checked.
        prose = re.sub(r"```.*?```", "", data, flags=re.S)
        for target in re.findall(r"\]\(([^\s)]+)\)", prose):
            parsed = urlsplit(target)
            if parsed.scheme or target.startswith("#"):
                continue
            dest = (full.parent / unquote(parsed.path)).resolve()
            if not dest.is_relative_to(ROOT):
                errors.append(f"Link lokal di luar root: {relative}; target perlu review.")
                continue
            dest_name = dest.relative_to(ROOT).as_posix()
            published_directory = dest.is_dir() and any(name.startswith(dest_name + "/") for name in names)
            if dest_name in local_only:
                notices.append("Tautan arsip lokal tidak dipublikasikan: " + dest_name)
            elif not dest.exists() or (dest_name not in names and not published_directory):
                errors.append(f"Link lokal hilang/di luar set {mode}: {relative} → {dest_name}")

    for notice in sorted(set(notices)):
        print("INFO: " + notice)
    for error in errors:
        print("ERROR: " + error)
    print(f"Repository checks: mode={mode}, files={checked}, excluded_local={excluded}, findings={len(errors)}")
    print("Batas: tidak menguji aplikasi, semua histori Git, kerahasiaan semantik, atau eksekusi CI remote.")
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main())
