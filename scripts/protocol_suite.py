#!/usr/bin/env python3
"""三种对外协议的端到端自检：chat/completions、responses、messages。

用法（在网关所在主机上）：
    python3 scripts/protocol_suite.py [base_url] [db_path]

默认连 http://127.0.0.1:3001，密钥取数据库里最近使用的那把有效令牌。
覆盖：非流式/流式、系统提示词、多轮上下文、工具调用、未知模型报错、
以及日志里"调用方式"的落库情况。
"""
import json, sqlite3, sys, time, urllib.request, urllib.error

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:3001"
DB_PATH = sys.argv[2] if len(sys.argv) > 2 else "/home/summer/spark-token-lite-data/one-api.db"
KEY = sqlite3.connect('file:' + DB_PATH + '?mode=ro', uri=True).execute(
    "select key from tokens where status=1 and deleted_at is null order by accessed_time desc limit 1").fetchone()[0]
MODEL = "deepseek-v4.1-flash"
results = []

def post(path, body, headers=None, timeout=180):
    h = {"Content-Type": "application/json"}
    h.update(headers or {})
    req = urllib.request.Request(BASE + path, data=json.dumps(body).encode(), headers=h, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.status, r.read().decode()
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode()
    except Exception as e:
        return 0, str(e)

def sse_text(data):
    text, reasoning, events = "", "", []
    for block in data.split("\n\n"):
        for line in block.split("\n"):
            if not line.startswith("data:"):
                continue
            payload = line[5:].strip()
            if payload in ("", "[DONE]"):
                continue
            try:
                obj = json.loads(payload)
            except Exception:
                continue
            t = obj.get("type", "")
            if t:
                events.append(t)
            if t == "response.output_text.delta":
                text += obj.get("delta", "")
            elif t in ("response.reasoning_summary_text.delta", "response.reasoning_text.delta"):
                reasoning += obj.get("delta", "")
            elif obj.get("choices"):
                d = (obj["choices"][0] or {}).get("delta", {}) or {}
                text += d.get("content") or ""
                reasoning += d.get("reasoning_content") or ""
            d2 = obj.get("delta") or {}
            if isinstance(d2, dict):
                if d2.get("type") == "text_delta":
                    text += d2.get("text", "")
                elif d2.get("type") == "thinking_delta":
                    reasoning += d2.get("thinking", "")
    return text, reasoning, events

def record(name, ok, detail):
    results.append((name, "PASS" if ok else "FAIL", detail))
    print(("[PASS] " if ok else "[FAIL] ") + name + " — " + detail)

AUTH = {"Authorization": "Bearer " + KEY}
CLAUDE = {"x-api-key": KEY, "anthropic-version": "2023-06-01"}

st, body = post("/v1/chat/completions", {"model": MODEL, "messages": [{"role": "user", "content": "只回答两个字：收到"}], "max_tokens": 400}, AUTH)
try:
    d = json.loads(body); c = d.get("choices") or []
    ok = st == 200 and c and (c[0]["message"].get("content") or "").strip()
    record("chat 非流式", bool(ok), ("http %s 内容=%r usage=%s" % (st, c[0]['message'].get('content'), d.get('usage', {}).get('total_tokens'))) if c else ("http %s %s" % (st, body[:120])))
except Exception:
    record("chat 非流式", False, "http %s %s" % (st, body[:120]))

st, body = post("/v1/chat/completions", {"model": MODEL, "messages": [{"role": "user", "content": "只回答两个字：收到"}], "max_tokens": 400, "stream": True}, AUTH)
txt, rea, ev = sse_text(body)
record("chat 流式", st == 200 and bool(txt.strip()) and "[DONE]" in body, "http %s 文本=%r 思考=%d字 DONE=%s" % (st, txt[:24], len(rea), "[DONE]" in body))

st, body = post("/v1/chat/completions", {"model": MODEL, "max_tokens": 400, "messages": [{"role": "system", "content": "你只能说三个字，多一个字都不行"}, {"role": "user", "content": "介绍一下你自己"}]}, AUTH)
d = json.loads(body) if st == 200 else {}
txt = ((d.get("choices") or [{}])[0].get("message", {}).get("content") or "")
record("chat 系统提示词", st == 200 and 0 < len(txt.strip()) <= 12, "http %s 回复=%r" % (st, txt))

st, body = post("/v1/chat/completions", {"model": MODEL, "max_tokens": 400, "messages": [{"role": "user", "content": "记住数字 42"}, {"role": "assistant", "content": "好的，42"}, {"role": "user", "content": "我刚才让你记的数字是多少？只回答数字"}]}, AUTH)
d = json.loads(body) if st == 200 else {}
txt = ((d.get("choices") or [{}])[0].get("message", {}).get("content") or "")
record("chat 多轮上下文", st == 200 and "42" in txt, "http %s 回复=%r" % (st, txt[:40]))

st, body = post("/v1/chat/completions", {"model": MODEL, "max_tokens": 300, "messages": [{"role": "user", "content": "北京现在天气怎么样？需要调用工具"}], "tools": [{"type": "function", "function": {"name": "get_weather", "description": "查天气", "parameters": {"type": "object", "properties": {"city": {"type": "string"}}, "required": ["city"]}}}], "tool_choice": "auto"}, AUTH)
d = json.loads(body) if st == 200 else {}
msg = ((d.get("choices") or [{}])[0].get("message") or {})
tc = msg.get("tool_calls") or []
record("chat 工具调用", st == 200 and bool(tc), "http %s tool_calls=%s" % (st, [t['function']['name'] for t in tc] if tc else "无"))

st, body = post("/v1/responses", {"model": MODEL, "input": "只回答两个字：收到", "max_output_tokens": 400}, AUTH)
try:
    d = json.loads(body)
    txt = "".join(c.get("text", "") for i in d.get("output", []) for c in (i.get("content") or []) if c.get("type") == "output_text")
    record("responses 非流式", st == 200 and d.get("object") == "response" and bool(txt.strip()), "http %s object=%s 文本=%r usage=%s" % (st, d.get('object'), txt[:24], bool(d.get('usage'))))
except Exception:
    record("responses 非流式", False, "http %s %s" % (st, body[:120]))

st, body = post("/v1/responses", {"model": MODEL, "input": "只回答两个字：收到", "max_output_tokens": 400, "stream": True}, AUTH)
txt, rea, ev = sse_text(body)
need = {"response.created", "response.completed"}
record("responses 流式", st == 200 and bool(txt.strip()) and need <= set(ev), "http %s 文本=%r 事件=%d个 缺失=%s" % (st, txt[:24], len(ev), sorted(need - set(ev)) or "无"))

st, body = post("/v1/responses", {"model": MODEL, "instructions": "你只能说三个字，多一个字都不行", "input": "介绍一下你自己", "max_output_tokens": 400}, AUTH)
d = json.loads(body) if st == 200 else {}
txt = "".join(c.get("text", "") for i in d.get("output", []) for c in (i.get("content") or []) if c.get("type") == "output_text")
record("responses instructions", st == 200 and 0 < len(txt.strip()) <= 12, "http %s 回复=%r" % (st, txt))

st, body = post("/v1/responses", {"model": MODEL, "max_output_tokens": 400, "input": [{"role": "user", "content": "记住数字 42"}, {"role": "assistant", "content": "好的，42"}, {"role": "user", "content": "刚才的数字是多少？只回答数字"}]}, AUTH)
d = json.loads(body) if st == 200 else {}
txt = "".join(c.get("text", "") for i in d.get("output", []) for c in (i.get("content") or []) if c.get("type") == "output_text")
record("responses 多轮上下文", st == 200 and "42" in txt, "http %s 回复=%r" % (st, txt[:40]))

st, body = post("/v1/messages", {"model": MODEL, "max_tokens": 400, "messages": [{"role": "user", "content": "只回答两个字：收到"}]}, CLAUDE)
try:
    d = json.loads(body)
    txt = "".join(b.get("text", "") for b in d.get("content", []) if b.get("type") == "text")
    record("messages 非流式", st == 200 and d.get("type") == "message" and bool(txt.strip()), "http %s type=%s 文本=%r stop=%s" % (st, d.get('type'), txt[:24], d.get('stop_reason')))
except Exception:
    record("messages 非流式", False, "http %s %s" % (st, body[:120]))

st, body = post("/v1/messages", {"model": MODEL, "max_tokens": 400, "stream": True, "messages": [{"role": "user", "content": "只回答两个字：收到"}]}, CLAUDE)
txt, rea, ev = sse_text(body)
need = {"message_start", "content_block_delta", "message_stop"}
record("messages 流式", st == 200 and bool(txt.strip()) and need <= set(ev), "http %s 文本=%r 事件=%s 缺失=%s" % (st, txt[:24], sorted(set(ev))[:6], sorted(need - set(ev)) or "无"))

st, body = post("/v1/messages", {"model": MODEL, "max_tokens": 400, "system": "你只能说三个字，多一个字都不行", "messages": [{"role": "user", "content": "介绍一下你自己"}]}, CLAUDE)
d = json.loads(body) if st == 200 else {}
txt = "".join(b.get("text", "") for b in d.get("content", []) if b.get("type") == "text")
record("messages system", st == 200 and 0 < len(txt.strip()) <= 12, "http %s 回复=%r" % (st, txt))

st, body = post("/v1/messages", {"model": MODEL, "max_tokens": 400, "messages": [{"role": "user", "content": "记住数字 42"}, {"role": "assistant", "content": "好的，42"}, {"role": "user", "content": "刚才的数字是多少？只回答数字"}]}, CLAUDE)
d = json.loads(body) if st == 200 else {}
txt = "".join(b.get("text", "") for b in d.get("content", []) if b.get("type") == "text")
record("messages 多轮上下文", st == 200 and "42" in txt, "http %s 回复=%r" % (st, txt[:40]))

st, body = post("/v1/messages", {"model": MODEL, "max_tokens": 400, "messages": [{"role": "user", "content": "北京天气如何？"}], "tools": [{"name": "get_weather", "description": "查天气", "input_schema": {"type": "object", "properties": {"city": {"type": "string"}}, "required": ["city"]}}]}, CLAUDE)
d = json.loads(body) if st == 200 else {}
tu = [b for b in d.get("content", []) if b.get("type") == "tool_use"]
record("messages 工具调用", st == 200 and bool(tu), "http %s tool_use=%s stop=%s" % (st, [t.get('name') for t in tu] if tu else "无", d.get('stop_reason')))

st, body = post("/v1/responses", {"model": "no-such-model-xyz", "input": "hi"}, AUTH)
record("responses 未知模型报错", st >= 400 or '"error"' in body, "http %s %s" % (st, body[:80]))

st, body = post("/v1/messages", {"model": "no-such-model-xyz", "max_tokens": 10, "messages": [{"role": "user", "content": "hi"}]}, CLAUDE)
record("messages 未知模型报错", st >= 400 or '"error"' in body, "http %s %s" % (st, body[:80]))

time.sleep(3)
c = sqlite3.connect('file:' + DB_PATH + '?mode=ro', uri=True)
rows = c.execute("select other, prompt_tokens, completion_tokens from logs order by id desc limit 14").fetchall()
kinds = {}
for (other, p, comp) in rows:
    try:
        k = json.loads(other or "{}").get("request_path", "?")
    except Exception:
        k = "?"
    kinds[k] = kinds.get(k, 0) + 1
record("日志调用方式记录", any("/v1/responses" in k for k in kinds) and any("/v1/messages" in k for k in kinds), "最近 14 条分布=%s" % kinds)

print("")
print("==== 汇总 ====")
p = sum(1 for _, s, _ in results if s == "PASS")
print("共 %d 项，PASS %d，FAIL %d" % (len(results), p, len(results) - p))
for n, s, d in results:
    if s == "FAIL":
        print("  FAIL:", n, "—", d)
