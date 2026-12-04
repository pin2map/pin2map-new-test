"use strict";

(function(root) {
  function createSupabasePilot({ url, publishableKey, fetch }) {
    const origin = new URL(url);
    if (origin.protocol !== "https:" || origin.href !== origin.origin + "/" ||
        !/^sb_publishable_[\w-]+$/.test(publishableKey)) {
      throw new Error("Provide an HTTPS project origin and a publishable key");
    }

    async function request(path, { method = "GET", token, payload, expected = 200 } = {}) {
      const headers = { apikey: publishableKey };
      if (token) headers.Authorization = "Bearer " + token;
      if (payload !== undefined) headers["Content-Type"] = "application/json";
      const response = await fetch(new URL(path, origin), {
        method, headers, body: JSON.stringify(payload),
        redirect: "error", cache: "no-store", signal: AbortSignal.timeout(20000)
      });
      if (response.status !== expected) {
        await response.body?.cancel();
        throw Object.assign(new Error("Supabase pilot request failed (HTTP " + response.status + ")"),
          { status: response.status });
      }
      return response;
    }

    return {
      async signIn(email, password) {
        const response = await request("/auth/v1/token?grant_type=password", {
          method: "POST", payload: { email, password }
        });
        const session = await response.json();
        if (!session.access_token || !session.user?.id) throw new Error("Incomplete pilot session");
        return { token: session.access_token, userId: session.user.id };
      },

      async createProject(token, id) {
        const response = await request("/rest/v1/sync_projects", {
          method: "POST", token, payload: { id }, expected: 201
        });
        await response.body?.cancel();
      },

      async submit(token, projectId, batchId, operations) {
        const response = await request("/rest/v1/rpc/apply_sync_batch", {
          method: "POST", token,
          payload: { p_project: projectId, p_batch: batchId, p_operations: operations }
        });
        return response.json();
      },

      async read(token, projectId, after) {
        const params = new URLSearchParams({
          project_id: "eq." + projectId, cursor: "gt." + after,
          select: "cursor,batch_id,operations", order: "cursor.asc"
        });
        const response = await request("/rest/v1/sync_batches?" + params, { token });
        return response.json();
      }
    };
  }

  const api = Object.freeze({ createSupabasePilot });
  root.Pin2MapSupabasePilot = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
