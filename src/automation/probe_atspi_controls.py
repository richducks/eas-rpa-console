#!/usr/bin/env python3
import json
import sys

try:
    import gi
    gi.require_version("Atspi", "2.0")
    from gi.repository import Atspi
except Exception:
    print(json.dumps({"ok": False, "code": "ACCESSIBILITY_RUNTIME_UNAVAILABLE"}, ensure_ascii=False))
    raise SystemExit(2)


def children(node):
    try:
        return [node.get_child_at_index(i) for i in range(node.get_child_count())]
    except Exception:
        return []


def walk(node, ancestors=(), depth=0, limit=14):
    if depth > limit:
        return
    yield node, ancestors
    current = ancestors + (role_name(node),)
    for child in children(node):
        yield from walk(child, current, depth + 1, limit)


def role_name(node):
    try:
        return (node.get_role_name() or "").strip().lower()
    except Exception:
        return ""


def name(node):
    try:
        return (node.get_name() or "").strip()
    except Exception:
        return ""


def process_id(node):
    try:
        return int(node.get_process_id())
    except Exception:
        return -1


def has_action(node):
    try:
        action = node.get_action_iface()
        return action is not None and action.get_n_actions() > 0
    except Exception:
        return False


def has_editable_text(node):
    try:
        return node.get_editable_text_iface() is not None
    except Exception:
        return False


def main():
    pid = int(sys.argv[1])
    title = sys.argv[2] if len(sys.argv) > 2 else ""
    desktop = Atspi.get_desktop(0)
    app = next((item for item in children(desktop) if process_id(item) == pid), None)
    if app is None:
        print(json.dumps({"ok": False, "code": "ACCESSIBILITY_APP_NOT_FOUND"}, ensure_ascii=False))
        return 3

    window = None
    for node, _ in walk(app):
        node_title = name(node)
        role = role_name(node)
        if title and title in node_title and any(token in role for token in ("frame", "window", "dialog")):
            window = node
            break
    window = window or app

    counts = {"comboBoxes": 0, "editableText": 0, "passwordFields": 0, "buttons": 0}
    signals = {"dataCenter": False, "username": False, "password": False, "loginButton": False}

    for node, ancestors in walk(window):
        role = role_name(node)
        node_name = name(node).lower()
        if "combo box" in role or role == "combo":
            counts["comboBoxes"] += 1
            if "数据中心" in node_name or "登录中心" in node_name or has_action(node):
                signals["dataCenter"] = True
        if "password" in role:
            counts["passwordFields"] += 1
            if has_editable_text(node):
                signals["password"] = True
        elif any(token in role for token in ("text", "entry")) and not any("combo" in item for item in ancestors):
            if has_editable_text(node):
                counts["editableText"] += 1
                if "用户名" in node_name or "用户" in node_name or "账号" in node_name or counts["editableText"] == 1:
                    signals["username"] = True
        if "button" in role:
            counts["buttons"] += 1
            if ("登录" in node_name or node_name in ("login", "sign in")) and has_action(node):
                signals["loginButton"] = True

    ready = all(signals.values())
    print(json.dumps({"ok": True, "code": "READY" if ready else "PARTIAL", "ready": ready, "signals": signals, "counts": counts}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
