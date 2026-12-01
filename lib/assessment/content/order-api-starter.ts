/** PUBLIC starter for be.order_api@1.0.0: the current (defective) service the student must fix. */
export const ORDER_API_STARTER = String.raw`# QuickKart order service (current production version).
# It runs, but support tickets report bugs. Fix it to meet the contract in the brief.
# You may restructure anything. Standard library only.


class OrderService:
    def __init__(self, catalog):
        # catalog: {sku: {"price": int paise, "stock": int}}
        self.catalog = {sku: dict(v) for sku, v in catalog.items()}
        self.orders = {}
        self.next_id = 1

    def handle(self, request):
        method = request.get("method")
        path = request.get("path", "")
        headers = request.get("headers") or {}
        body = request.get("body")
        user = headers.get("X-User") or "anonymous"

        if method == "POST" and path == "/orders":
            return self.create_order(user, body, headers.get("Idempotency-Key"))
        if method == "GET" and path.startswith("/orders?") or (method == "GET" and path == "/orders"):
            return self.list_orders(user, path)
        if method == "GET" and path.startswith("/orders/"):
            return self.get_order(user, path[len("/orders/"):])
        if method == "POST" and path.startswith("/orders/") and path.endswith("/transition"):
            order_id = path[len("/orders/"):-len("/transition")]
            return self.transition(user, order_id, body)
        return {"status": 404, "body": {"error": "not_found"}}

    def create_order(self, user, body, idempotency_key):
        items = (body or {}).get("items")
        if not items:
            return {"status": 400, "body": {"error": "invalid_request"}}
        lines = []
        total = 0
        for line in items:
            sku = line.get("sku")
            qty = line.get("qty")
            if sku not in self.catalog:
                return {"status": 400, "body": {"error": "invalid_request"}}
            item = self.catalog[sku]
            if item["stock"] < qty:
                return {"status": 409, "body": {"error": "insufficient_stock"}}
            item["stock"] -= qty
            lines.append({"sku": sku, "qty": qty, "unit_price": item["price"]})
            total += qty * item["price"]
        order = {"id": self.next_id, "user": user, "items": lines, "total": total, "status": "pending"}
        self.orders[order["id"]] = order
        self.next_id += 1
        return {"status": 201, "body": order}

    def get_order(self, user, raw_id):
        try:
            order = self.orders.get(int(raw_id))
        except ValueError:
            order = None
        if order is None:
            return {"status": 404, "body": {"error": "not_found"}}
        return {"status": 200, "body": order}

    def list_orders(self, user, path):
        params = {}
        if "?" in path:
            for part in path.split("?", 1)[1].split("&"):
                if "=" in part:
                    k, v = part.split("=", 1)
                    params[k] = v
        page = int(params.get("page", 1))
        size = int(params.get("size", 10))
        mine = [o for o in self.orders.values() if o["user"] == user]
        start = page * size
        return {"status": 200, "body": {"items": mine[start:start + size], "page": page, "size": size, "total": len(mine)}}

    def transition(self, user, raw_id, body):
        try:
            order = self.orders.get(int(raw_id))
        except ValueError:
            order = None
        if order is None or order["user"] != user:
            return {"status": 404, "body": {"error": "not_found"}}
        order["status"] = (body or {}).get("to")
        return {"status": 200, "body": order}
`;
