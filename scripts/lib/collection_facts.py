#!/usr/bin/env python3
"""Read-only facts about the bundled infra.automation_development_office collection.

Used by scripts/generate-component-docs.mjs so component documentation is mined
from the same tarball Preflight Init executes (never from a sibling checkout).
Prints one JSON document on stdout. Does not modify anything.
"""
import json
import re
import sys
import tarfile
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parents[2]
COLLECTIONS = ROOT / "collections"
TAR_RE = re.compile(r"infra-automation_development_office-(\d+(?:\.\d+)*)\.tar\.gz$")


def newest_tarball():
    candidates = []
    for path in COLLECTIONS.glob("infra-automation_development_office-*.tar.gz"):
        match = TAR_RE.search(path.name)
        if match:
            candidates.append((tuple(int(p) for p in match.group(1).split(".")), path))
    if not candidates:
        return None
    return sorted(candidates)[-1][1]


def main():
    tar_path = newest_tarball()
    if not tar_path:
        json.dump({"available": False, "reason": "no collection tarball in collections/"}, sys.stdout)
        return
    facts = {
        "available": True,
        "tarball": tar_path.name,
        "jt_map": {},
        "defaults": {},
        "playbooks": {},
        "playbook_roles": {},
        "jts": {},
        "roles": [],
    }
    with tarfile.open(tar_path, "r:gz") as tar:
        names = tar.getnames()
        # Job-template component map (what bootstrap generates per component key).
        gen = tar.extractfile("roles/bootstrap_controller/tasks/generate_aap_configs.yml")
        for task in yaml.safe_load(gen) or []:
            fact = task.get("ansible.builtin.set_fact") if isinstance(task, dict) else None
            if fact and "bootstrap_controller_job_template_component_map" in fact:
                facts["jt_map"] = {
                    key: [re.sub(r"\.jt\.yml$", "", item) for item in value]
                    for key, value in fact["bootstrap_controller_job_template_component_map"].items()
                }
        # Collection-side defaults per component key.
        defaults_file = tar.extractfile("roles/bootstrap_resolve_component/files/components_defaults.yml")
        facts["defaults"] = (yaml.safe_load(defaults_file) or {}).get("components_defaults", {})
        # Shipped playbook seeds, grouped by top-level directory.
        prefix = "roles/bootstrap_generate_playbook_repo/files/playbooks/"
        for name in names:
            if not name.startswith(prefix) or not name.endswith(".yml"):
                continue
            rel = name[len(prefix):]
            top = rel.split("/")[0]
            if "/tasks/" in rel:
                continue
            facts["playbooks"].setdefault(top, []).append(rel)
        for key in facts["playbooks"]:
            facts["playbooks"][key].sort()
        role_re = re.compile(r"infra\.automation_development_office\.([a-z0-9_]+)")
        for files in facts["playbooks"].values():
            for rel in files:
                member = tar.extractfile(prefix + rel)
                text = member.read().decode("utf-8", "replace") if member else ""
                seen = []
                for role in role_re.findall(text):
                    if role not in seen:
                        seen.append(role)
                facts["playbook_roles"]["playbooks/" + rel] = seen
        jt_prefix = "roles/bootstrap_controller/files/job_templates/"
        for name in names:
            if not name.startswith(jt_prefix) or not name.endswith(".jt.yml"):
                continue
            doc = yaml.safe_load(tar.extractfile(name)) or {}
            templates = doc.get("controller_templates") or []
            if templates:
                first = templates[0]
                facts["jts"][re.sub(r"\.jt\.yml$", "", name[len(jt_prefix):])] = {
                    "name": first.get("name", ""),
                    "description": first.get("description", ""),
                    "playbook": first.get("playbook", ""),
                }
        facts["roles"] = sorted(
            {m.group(1) for n in names for m in [re.match(r"^roles/([a-z0-9_]+)/README\.md$", n)] if m}
        )
    json.dump(facts, sys.stdout, sort_keys=True)


if __name__ == "__main__":
    main()
