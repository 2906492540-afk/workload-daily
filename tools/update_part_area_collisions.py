#!/usr/bin/env python3
"""Generate and verify the part-area indexes from the model packages."""
import argparse
import json
import re
from collections import defaultdict
from pathlib import Path

MAP_BEGIN = "// BEGIN GENERATED PART AREA MAP"
MAP_END = "// END GENERATED PART AREA MAP"
BEGIN = "// BEGIN GENERATED PART AREA COLLISIONS"
END = "// END GENERATED PART AREA COLLISIONS"


def catalog(models_dir):
    files = sorted(models_dir.glob("*/parts.json"))
    if not files:
        raise ValueError(f"No model parts files found in {models_dir}")
    by_id = defaultdict(list)
    for file in files:
        data = json.loads(file.read_text(encoding="utf-8-sig"))
        parts = data.get("parts", []) if isinstance(data, dict) else data
        if not isinstance(parts, list):
            raise ValueError(f"Invalid parts list: {file}")
        for part in parts:
            if not isinstance(part, dict) or not part.get("id"):
                continue
            by_id[str(part["id"]).strip()].append({
                "areaId": file.parent.name,
                "mark": str(part.get("mark") or "").strip(),
                "spec": str(part.get("spec") or "").strip(),
            })
    return by_id


def block(source, begin, end, assignment, value, newline):
    generated = newline.join([begin, assignment + json.dumps(value, ensure_ascii=False, separators=(",", ":")) + ";", end])
    if begin in source or end in source:
        if source.count(begin) != 1 or source.count(end) != 1:
            raise ValueError("Invalid generated block markers")
        start = source.index(begin)
        stop = source.index(end, start) + len(end)
        return source[:start] + generated + source[stop:]
    match = re.search(re.escape(assignment) + r"[^\r\n]*", source)
    if match:
        return source[:match.start()] + generated + source[match.end():]
    return source.rstrip("\r\n") + newline + newline + generated + newline


def generate(source, by_id, newline):
    match = re.search(r"globalThis\.PART_AREA_MAP = ([^\r\n]*);", source)
    existing = json.loads(match.group(1)) if match else {}
    # Keep the previous first choice for collisions while that area still exists.
    primary = {}
    for key in existing:
        if key in by_id:
            candidates = {v["areaId"] for v in by_id[key]}
            primary[key] = existing[key] if existing[key] in candidates else by_id[key][0]["areaId"]
    for key in sorted(by_id):
        if key not in primary:
            primary[key] = by_id[key][0]["areaId"]
    collisions = {key: values for key, values in sorted(by_id.items())
                  if len({v["areaId"] for v in values}) > 1}
    source = block(source, MAP_BEGIN, MAP_END, "globalThis.PART_AREA_MAP = ", primary, newline)
    source = block(source, BEGIN, END, "globalThis.PART_AREA_COLLISIONS = ", collisions, newline)
    return source, len(primary), len(collisions)


def main():
    root = Path(__file__).resolve().parents[1]
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--models-dir", type=Path, default=root / "models")
    parser.add_argument("--file", type=Path, default=root / "js" / "part-areas.js")
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    raw = args.file.read_bytes()
    source = raw.decode("utf-8")
    newline = "\r\n" if b"\r\n" in raw else "\n"
    result, count, collisions = generate(source, catalog(args.models_dir), newline)
    if args.check:
        if result != source:
            raise SystemExit("Part area indexes are out of date")
    elif result != source:
        args.file.write_bytes(result.encode("utf-8"))
    print(f"Part areas: {count}, cross-area IDs: {collisions}")


if __name__ == "__main__":
    main()
