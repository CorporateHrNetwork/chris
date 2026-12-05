import {
  useCallback,
  useEffect,
  useState,
} from "react";

import {
  apiRequest,
  getAuthToken,
} from "../services/api";

const emptyList = [];

function useAuthorization() {
  const [profile, setProfile] = useState(null);
  const [loading, setLoading] = useState(() => Boolean(getAuthToken()));
  const [error, setError] = useState("");

  const fetchAuthorization = useCallback((signal) =>
    apiRequest("/api/auth/me", { signal })
      .then((result) => {
        if (signal?.aborted) return;
        setProfile(result.data || null);
        setError("");
      })
      .catch((err) => {
        if (signal?.aborted) return;
        console.error("CHRIS authorization profile error:", err);
        setProfile(null);
        setError(err.message || "Unable to load access permissions.");
      })
      .finally(() => {
        if (!signal?.aborted) setLoading(false);
      }), []);

  useEffect(() => {
    if (!getAuthToken()) return;
    const controller = new AbortController();
    fetchAuthorization(controller.signal);
    return () => controller.abort();
  }, [fetchAuthorization]);

  const loadAuthorization = useCallback(() => {
    setError("");
    if (!getAuthToken()) {
      setProfile(null);
      setLoading(false);
      return Promise.resolve();
    }
    setLoading(true);
    return fetchAuthorization();
  }, [fetchAuthorization]);

  const permissions =
    profile?.permissions || emptyList;

  const roles =
    profile?.roles || emptyList;

  const hasPermission = useCallback(
    (permission) =>
      permissions.includes(permission),
    [permissions]
  );

  const hasAnyPermission = useCallback(
    (...requiredPermissions) =>
      requiredPermissions.some(
        (permission) =>
          permissions.includes(permission)
      ),
    [permissions]
  );

  const hasAllPermissions = useCallback(
    (...requiredPermissions) =>
      requiredPermissions.every(
        (permission) =>
          permissions.includes(permission)
      ),
    [permissions]
  );

  const hasRole = useCallback(
    (role) => roles.includes(role),
    [roles]
  );

  return {
    profile,
    roles,
    permissions,
    loading,
    error,
    hasPermission,
    hasAnyPermission,
    hasAllPermissions,
    hasRole,
    refreshAuthorization: loadAuthorization,
  };
}

export default useAuthorization;
