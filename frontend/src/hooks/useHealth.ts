import { useCallback, useEffect, useState } from 'react';
import { fetchHealth } from '../services/api';
import type { HealthResponse, MicPermissionState } from '../types';

export function useSystemStatus() {
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [healthError, setHealthError] = useState<boolean>(false);
  const [micPermission, setMicPermission] = useState<MicPermissionState>('prompt');

  const refreshHealth = useCallback(async () => {
    try {
      const data = await fetchHealth();
      setHealth(data);
      setHealthError(false);
    } catch {
      setHealthError(true);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    fetchHealth(controller.signal)
      .then((data) => {
        setHealth(data);
        setHealthError(false);
      })
      .catch(() => {
        setHealthError(true);
      });
    const interval = window.setInterval(() => {
      void refreshHealth();
    }, 30_000);
    return () => {
      controller.abort();
      window.clearInterval(interval);
    };
  }, [refreshHealth]);

  useEffect(() => {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setMicPermission('unsupported');
      return;
    }
    if (!navigator.permissions?.query) return;
    let mounted = true;
    let statusObj: PermissionStatus | null = null;
    navigator.permissions
      .query({ name: 'microphone' as PermissionName })
      .then((perm) => {
        if (!mounted) return;
        statusObj = perm;
        setMicPermission(perm.state as MicPermissionState);
        perm.onchange = () => {
          if (mounted) setMicPermission(perm.state as MicPermissionState);
        };
      })
      .catch(() => {});
    return () => {
      mounted = false;
      if (statusObj) statusObj.onchange = null;
    };
  }, []);

  return { health, healthError, micPermission, setMicPermission, refreshHealth };
}
