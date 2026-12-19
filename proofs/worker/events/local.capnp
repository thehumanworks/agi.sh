using Workerd = import "/workerd/workerd.capnp";

const config :Workerd.Config = (
  sockets = [(name = "http", address = "127.0.0.1:0", http = (), service = "demo")],
  services = [
    (name = "demo", worker = (
      compatibilityDate = "2026-12-17",
      modules = [(name = "worker.mjs", esModule = embed "worker.mjs")],
      globalOutbound = "keys",
      bindings = [
        (name = "ACCESS_AUD", text = "local"),
        (name = "OWNER_EMAIL", text = "owner@example.invalid"),
        (name = "DEMO", durableObjectNamespace = (className = "Demo"))
      ],
      durableObjectNamespaces = [(className = "Demo", uniqueKey = "local-demo", enableSql = true)],
      durableObjectStorage = (localDisk = "storage")
    )),
    (name = "storage", disk = (path = "storage", writable = true)),
    (name = "keys", worker = (
      compatibilityDate = "2026-12-17",
      modules = [(name = "keys.mjs", esModule =
        "export default {fetch(request,env) {return request.url === 'https://nothumanlabs.cloudflareaccess.com/cdn-cgi/access/certs' ? Response.json(env.JWKS) : new Response(null,{status:404})}}")],
      bindings = [(name = "JWKS", json = embed "keys.json")]
    ))
  ]
);
