"""HTTPS-shaped but entirely intercepted RPC fixture; no DNS/network call."""
RPC_ENDPOINT = "https://easy-pro-rpc-fixture.invalid"
RPC_PREFIX = RPC_ENDPOINT + "/rest/v1/rpc/"
CORS = {
    "access-control-allow-origin": "*",
    "access-control-allow-methods": "POST, OPTIONS",
    "access-control-allow-headers": "apikey, authorization, content-type",
}


def mock_training_rpc(page, *, pull, calls=None):
    """Allow only the two local fixture operations, not arbitrary RPC hosts.

    The enclosing page fixture blocks every non-loopback request. The .invalid
    host is matched more specifically and fulfilled in the test runner, never
    actually contacted. Capture POSTs only: CORS preflight is not a data read.
    """
    def fulfill(route):
        request = route.request
        name = request.url[len(RPC_PREFIX):]
        if name not in ("easy_lite_pull", "easy_lite_push"):
            route.abort()
            return
        if request.method == "OPTIONS":
            route.fulfill(status=204, headers=CORS, body="")
            return
        if request.method != "POST":
            route.abort()
            return
        body = request.post_data_json
        if calls is not None:
            calls.append((request.url, body))
        data = pull() if name == "easy_lite_pull" else {
            "applied": len(body["p_items"]), "kept": 0,
        }
        route.fulfill(json=data, headers=CORS)
    page.route(RPC_PREFIX + "**", fulfill)
