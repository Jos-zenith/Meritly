/**
 * SERVER-ONLY calibration material for be.order_api@1.0.0 (answer keys: keep private).
 * REFERENCE meets the contract. ALTERNATIVE is a structurally different valid implementation.
 * Each MUTANT is the reference with ONE realistic defect; `expectFail` lists the cases that defect
 * must fail (and no others), which is what calibration checks.
 */
import "server-only";

export const REFERENCE = String.raw`
import copy
import re

NEXT = {"pending": {"paid", "cancelled"}, "paid": {"shipped", "cancelled"}, "shipped": {"delivered"}, "delivered": set(), "cancelled": set()}


def _err(status, code):
    return {"status": status, "body": {"error": code}}


def _pos_int(x):
    return isinstance(x, int) and not isinstance(x, bool) and x > 0


class OrderService:
    def __init__(self, catalog):
        self.catalog = {sku: dict(v) for sku, v in catalog.items()}
        self.orders = {}
        self.next_id = 1
        self.keys = {}

    def handle(self, request):
        headers = request.get("headers") or {}
        user = headers.get("X-User")
        if not isinstance(user, str) or not user.strip():
            return _err(401, "unauthenticated")
        method = request.get("method")
        path, _, query = (request.get("path") or "").partition("?")
        body = request.get("body")
        if method == "POST" and path == "/orders":
            return self._create(user, body, headers.get("Idempotency-Key"))
        if method == "GET" and path == "/orders":
            return self._list(user, query)
        m = re.fullmatch(r"/orders/([^/]+)(/transition)?", path)
        if m and method == "GET" and not m.group(2):
            return self._get(user, m.group(1))
        if m and method == "POST" and m.group(2):
            return self._transition(user, m.group(1), body)
        return _err(404, "not_found")

    def _create(self, user, body, key):
        if key is not None:
            prev = self.keys.get((user, key))
            if prev is not None:
                if prev[0] == body:
                    return copy.deepcopy(prev[1])
                return _err(422, "idempotency_key_reused")
        resp = self._create_inner(user, body)
        if key is not None and resp["status"] == 201:
            self.keys[(user, key)] = (copy.deepcopy(body), copy.deepcopy(resp))
        return resp

    def _create_inner(self, user, body):
        items = body.get("items") if isinstance(body, dict) else None
        if not isinstance(items, list) or not items:
            return _err(400, "invalid_request")
        seen = set()
        for line in items:
            if not isinstance(line, dict):
                return _err(400, "invalid_request")
            sku, qty = line.get("sku"), line.get("qty")
            if not isinstance(sku, str) or sku not in self.catalog or sku in seen or not _pos_int(qty):
                return _err(400, "invalid_request")
            seen.add(sku)
        for line in items:
            if self.catalog[line["sku"]]["stock"] < line["qty"]:
                return _err(409, "insufficient_stock")
        lines = []
        for line in items:
            item = self.catalog[line["sku"]]
            item["stock"] -= line["qty"]
            lines.append({"sku": line["sku"], "qty": line["qty"], "unit_price": item["price"]})
        order = {"id": self.next_id, "user": user, "items": lines, "total": sum(l["qty"] * l["unit_price"] for l in lines), "status": "pending"}
        self.orders[order["id"]] = order
        self.next_id += 1
        return {"status": 201, "body": copy.deepcopy(order)}

    def _own(self, user, raw):
        if not raw.isdigit():
            return None
        order = self.orders.get(int(raw))
        return order if order and order["user"] == user else None

    def _get(self, user, raw):
        order = self._own(user, raw)
        return {"status": 200, "body": copy.deepcopy(order)} if order else _err(404, "not_found")

    def _list(self, user, query):
        params = dict(p.split("=", 1) for p in query.split("&") if "=" in p)
        page, size = params.get("page", "1"), params.get("size", "10")
        if not page.isdigit() or not size.isdigit():
            return _err(400, "invalid_request")
        page, size = int(page), int(size)
        if page < 1 or not 1 <= size <= 50:
            return _err(400, "invalid_request")
        mine = sorted((o for o in self.orders.values() if o["user"] == user), key=lambda o: o["id"])
        return {"status": 200, "body": {"items": copy.deepcopy(mine[(page - 1) * size: page * size]), "page": page, "size": size, "total": len(mine)}}

    def _transition(self, user, raw, body):
        order = self._own(user, raw)
        if not order:
            return _err(404, "not_found")
        to = body.get("to") if isinstance(body, dict) else None
        if not isinstance(to, str) or to not in NEXT:
            return _err(400, "invalid_request")
        if to not in NEXT[order["status"]]:
            return _err(409, "invalid_transition")
        if to == "cancelled":
            for l in order["items"]:
                self.catalog[l["sku"]]["stock"] += l["qty"]
        order["status"] = to
        return {"status": 200, "body": copy.deepcopy(order)}
`;

/** A different, equally valid design: dispatch table, dataclass orders, reservation list rollback. */
export const ALTERNATIVE = String.raw`
from dataclasses import dataclass, field, asdict
import json


@dataclass
class Order:
    id: int
    user: str
    items: list
    total: int
    status: str = "pending"


ALLOWED = {("pending", "paid"), ("pending", "cancelled"), ("paid", "shipped"), ("paid", "cancelled"), ("shipped", "delivered")}
KNOWN = {"pending", "paid", "shipped", "delivered", "cancelled"}


class OrderService:
    def __init__(self, catalog):
        self.stock = {k: v["stock"] for k, v in catalog.items()}
        self.price = {k: v["price"] for k, v in catalog.items()}
        self.orders = []
        self.idem = {}

    def handle(self, req):
        user = (req.get("headers") or {}).get("X-User") or ""
        if not user.strip():
            return {"status": 401, "body": {"error": "unauthenticated"}}
        path = req.get("path") or ""
        base, query = (path.split("?", 1) + [""])[:2]
        parts = [p for p in base.split("/") if p]
        method = req.get("method")
        try:
            if parts == ["orders"] and method == "POST":
                return self.create(user, req.get("body"), (req.get("headers") or {}).get("Idempotency-Key"))
            if parts == ["orders"] and method == "GET":
                return self.page(user, query)
            if len(parts) == 2 and parts[0] == "orders" and method == "GET":
                o = self.find(user, parts[1])
                return {"status": 200, "body": asdict(o)} if o else self.nf()
            if len(parts) == 3 and parts[0] == "orders" and parts[2] == "transition" and method == "POST":
                return self.move(user, parts[1], req.get("body"))
        except (TypeError, ValueError, AttributeError):
            return {"status": 400, "body": {"error": "invalid_request"}}
        return self.nf()

    @staticmethod
    def nf():
        return {"status": 404, "body": {"error": "not_found"}}

    def find(self, user, raw):
        try:
            i = int(raw)
        except ValueError:
            return None
        if str(i) != raw or i < 1 or i > len(self.orders):
            return None
        o = self.orders[i - 1]
        return o if o.user == user else None

    def create(self, user, body, key):
        fingerprint = json.dumps(body, sort_keys=True)
        if key is not None and (user, key) in self.idem:
            fp, resp = self.idem[(user, key)]
            return json.loads(resp) if fp == fingerprint else {"status": 422, "body": {"error": "idempotency_key_reused"}}
        items = body.get("items") if isinstance(body, dict) else None
        if not items or not isinstance(items, list):
            return {"status": 400, "body": {"error": "invalid_request"}}
        skus = [l.get("sku") for l in items]
        if len(set(skus)) != len(skus) or any(s not in self.stock for s in skus):
            return {"status": 400, "body": {"error": "invalid_request"}}
        if any(type(l.get("qty")) is not int or l["qty"] <= 0 for l in items):
            return {"status": 400, "body": {"error": "invalid_request"}}
        reserved = []
        for l in items:
            if self.stock[l["sku"]] < l["qty"]:
                for sku, q in reserved:
                    self.stock[sku] += q
                return {"status": 409, "body": {"error": "insufficient_stock"}}
            self.stock[l["sku"]] -= l["qty"]
            reserved.append((l["sku"], l["qty"]))
        lines = [{"sku": l["sku"], "qty": l["qty"], "unit_price": self.price[l["sku"]]} for l in items]
        o = Order(len(self.orders) + 1, user, lines, sum(x["qty"] * x["unit_price"] for x in lines))
        self.orders.append(o)
        resp = {"status": 201, "body": asdict(o)}
        if key is not None:
            self.idem[(user, key)] = (fingerprint, json.dumps(resp))
        return json.loads(json.dumps(resp))

    def page(self, user, query):
        q = dict(kv.split("=", 1) for kv in query.split("&") if "=" in kv)
        page, size = int(q.get("page", "1")), int(q.get("size", "10"))
        if page < 1 or size < 1 or size > 50:
            raise ValueError
        mine = [asdict(o) for o in self.orders if o.user == user]
        return {"status": 200, "body": {"items": mine[(page - 1) * size: page * size], "page": page, "size": size, "total": len(mine)}}

    def move(self, user, raw, body):
        o = self.find(user, raw)
        if not o:
            return self.nf()
        to = body.get("to")
        if to not in KNOWN:
            return {"status": 400, "body": {"error": "invalid_request"}}
        if (o.status, to) not in ALLOWED:
            return {"status": 409, "body": {"error": "invalid_transition"}}
        if to == "cancelled":
            for l in o.items:
                self.stock[l["sku"]] += l["qty"]
        o.status = to
        return {"status": 200, "body": asdict(o)}
`;

const mutate = (find: string, replace: string) => {
  if (!REFERENCE.includes(find)) throw new Error(`mutant anchor not found: ${find.slice(0, 40)}`);
  return REFERENCE.replace(find, replace);
};

export const MUTANTS: { id: string; defect: string; source: string; expectFail: string[] }[] = [
  { id: "no_ownership_check", defect: "GET returns any user's order", source: mutate(`return order if order and order["user"] == user else None`, `return order`), expectFail: ["ownership", "mixed_session"] },
  { id: "ignores_idempotency_key", defect: "Idempotency-Key ignored", source: mutate(`        if key is not None:\n            prev = self.keys.get((user, key))`, `        if False:\n            prev = self.keys.get((user, key))`), expectFail: ["idempotent_retry", "idempotency_scope", "mixed_session"] },
  { id: "partial_reservation", defect: "stock decremented line by line before checking all lines", source: mutate(`        for line in items:\n            if self.catalog[line["sku"]]["stock"] < line["qty"]:\n                return _err(409, "insufficient_stock")\n        lines = []\n        for line in items:\n            item = self.catalog[line["sku"]]\n            item["stock"] -= line["qty"]`, `        lines = []\n        for line in items:\n            item = self.catalog[line["sku"]]\n            if item["stock"] < line["qty"]:\n                return _err(409, "insufficient_stock")\n            item["stock"] -= line["qty"]`), expectFail: ["no_partial_reservation"] },
  { id: "accepts_bad_qty", defect: "quantity not validated", source: mutate(`or sku in seen or not _pos_int(qty):`, `or sku in seen:`), expectFail: ["invalid_payloads"] },
  { id: "no_restock_on_cancel", defect: "cancel does not return stock", source: mutate(`        if to == "cancelled":\n            for l in order["items"]:\n                self.catalog[l["sku"]]["stock"] += l["qty"]\n`, ``), expectFail: ["cancel_restocks", "mixed_session"] },
  { id: "pagination_off_by_one", defect: "page numbering starts at 0", source: mutate(`mine[(page - 1) * size: page * size]`, `mine[page * size: (page + 1) * size]`), expectFail: ["list_and_paginate", "pagination_params"] },
  { id: "anonymous_allowed", defect: "missing X-User treated as a user", source: mutate(`        if not isinstance(user, str) or not user.strip():\n            return _err(401, "unauthenticated")\n`, `        user = user or "anonymous"\n`), expectFail: ["auth_required"] },
  { id: "any_transition", defect: "transitions not validated", source: mutate(`        if to not in NEXT[order["status"]]:\n            return _err(409, "invalid_transition")\n`, ``), expectFail: ["illegal_transitions"] },
];
