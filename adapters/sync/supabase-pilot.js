"use strict";

(function(root) {
  function createSupabasePilot({ url, publishableKey, fetch }) {
    const origin = new URL(url);
    if (origin.protocol !== "https:" || origin.href !== origin.origin + "/" ||
        !/^sb_publishable_[\w-]+$/.test(publishableKey)) {
      throw new Error("Provide an HTTPS project origin and a publishable key");
    }

    async function request(path, { method = "GET", token, payload, gpx, expected = 200 } = {}) {
      const headers = { apikey: publishableKey };
      if (token) headers.Authorization = "Bearer " + token;
      if (payload !== undefined) headers["Content-Type"] = "application/json";
      if (gpx !== undefined) headers["Content-Type"] = "application/gpx+xml";
      const response = await fetch(new URL(path, origin), {
        method, headers, body: gpx ?? JSON.stringify(payload),
        redirect: "error", cache: "no-store", signal: AbortSignal.timeout(20000)
      });
      if (response.status !== expected) {
        await response.body?.cancel();
        throw Object.assign(new Error("Supabase pilot request failed (HTTP " + response.status + ")"),
          { status: response.status });
      }
      return response;
    }

    function gpxPath(projectId, digest) {
      if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(projectId) ||
          !/^[0-9a-f]{64}$/.test(digest)) throw new Error("Invalid pilot attachment path");
      return "/pin2map-sync-pilot/" + projectId + "/" + digest + ".gpx";
    }

    async function readGpx(token, projectId, digest) {
      const response = await request("/storage/v1/object/authenticated" + gpxPath(projectId, digest), { token });
      return new Uint8Array(await response.arrayBuffer());
    }

    async function authenticate(grantType, payload) {
      const response = await request("/auth/v1/token?grant_type=" + grantType, {
        method: "POST", payload
      });
      const session = await response.json();
      if (!session.access_token || !session.user?.id) throw new Error("Incomplete pilot session");
      return { token: session.access_token, userId: session.user.id, refreshToken: session.refresh_token };
    }

    return {
      readGpx,

      async storeGpx(token, projectId, digest, bytes) {
        try {
          const response = await request("/storage/v1/object" + gpxPath(projectId, digest), {
            method: "POST", token, gpx: bytes
          });
          await response.body?.cancel();
        } catch (error) {
          if (![400, 409].includes(error.status)) throw error;
          // A lost upload response may leave the immutable object in place.
          const existing = await readGpx(token, projectId, digest).catch(() => null);
          if (!existing) throw error;
          if (existing.length !== bytes.length || !existing.every((byte, i) => byte === bytes[i])) {
            throw new Error("Stored pilot GPX content differs");
          }
        }
      },

      signIn(email, password) {
        return authenticate("password", { email, password });
      },

      refreshSession(refreshToken) {
        return authenticate("refresh_token", { refresh_token: refreshToken });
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
