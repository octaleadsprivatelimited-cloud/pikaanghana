import { useCallback, useEffect, useState } from "react";
import { commerceApi } from "./commerce-api";

export type MediaStorageStatus = {
  provider: "local" | "s3";
  configured: boolean;
  uploadsEnabled: boolean;
  durable: boolean;
  connectivity: "not-tested";
  reason: null | "S3_CONFIGURATION_INCOMPLETE" | "EPHEMERAL_LOCAL_STORAGE";
  retentionPolicy: "retain-published";
};

export function useMediaStorage() {
  const [data, setData] = useState<MediaStorageStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => { setLoading(true); setError(""); setAttempt(value => value + 1); }, []);

  useEffect(() => {
    let active = true;
    setLoading(true); setError("");
    commerceApi<MediaStorageStatus>("/api/v1/admin/media/storage")
      .then(value => { if (active) setData(value); })
      .catch(reason => { if (active) setError(reason instanceof Error ? reason.message : "Upload settings could not be checked."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [attempt]);

  return { data, loading, error, retry, uploadsEnabled: Boolean(data?.uploadsEnabled && !loading && !error) };
}

export type MediaStorageState = ReturnType<typeof useMediaStorage>;
