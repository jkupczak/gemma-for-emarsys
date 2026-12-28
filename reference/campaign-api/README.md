# Campaign API reference captures

Artifacts from debugging `content-blocks.gservice.emarsys.net` campaign loads and handshake token calls.

| File | Description |
|------|-------------|
| `handshake-token-request.md` | Documented GET handshake request/response (headers, URL shape). |
| `handshake-token-response.json` | Sample JSON response body. |
| `examples/campaign-get-response-*.txt` | Full or large `campaign-get` style payloads for fixture work. |
| `snippets/campaign-get-browser-fetch.txt` | Browser `fetch(...)` snippet from DevTools (may contain expired session tokens — do not treat as secrets to reuse). |
| `snippets/campaign-get-initiator.txt` | Initiator / stack context for the same request. |