export default {
  fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname === "/healthz") {
      return new Response(env.COMMIT, { headers: { "Cache-Control": "no-store" } });
    }
    if (pathname === "/") return new Response("Hello from agi.sh");
    return new Response("Not found", { status: 404 });
  },
};
