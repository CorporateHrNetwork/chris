import { useCallback, useEffect, useRef, useState } from "react";
import { apiRequest } from "../services/api";

const emptyList = [];

export default function usePayrollResource(path, initial = emptyList) {
  const [result, setResult] = useState(null);
  const request = useRef(null);
  const activePath = useRef(null);

  const fetchResource = useCallback(async () => {
    if (activePath.current !== path) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    try {
      const response = await apiRequest(path, { signal: controller.signal });
      if (!controller.signal.aborted) {
        setResult({ path, data: response?.data, error: "", loading: false });
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        setResult((previous) => ({
          path,
          data: previous?.path === path ? previous.data : undefined,
          error: error.message || "Unable to load data.",
          loading: false,
        }));
      }
    }
  }, [path]);

  useEffect(() => {
    activePath.current = path;
    fetchResource();
    return () => {
      activePath.current = null;
      request.current?.abort();
    };
  }, [path, fetchResource]);

  const load = useCallback(async () => {
    if (activePath.current !== path) return;
    setResult((previous) => ({
      path,
      data: previous?.path === path ? previous.data : undefined,
      error: "",
      loading: true,
    }));
    return fetchResource();
  }, [path, fetchResource]);

  const setError = useCallback((error) => {
    if (activePath.current !== path) return;
    setResult((previous) => ({
      path,
      data: previous?.path === path ? previous.data : undefined,
      loading: previous?.path === path ? previous.loading : false,
      error,
    }));
  }, [path]);

  const current = result?.path === path ? result : null;
  return {
    data: current?.data ?? initial,
    loading: current?.loading ?? true,
    error: current?.error ?? "",
    setError,
    load,
  };
}
