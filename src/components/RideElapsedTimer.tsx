import { memo, useEffect, useState } from 'react';

interface RideElapsedTimerProps {
  status: 'waiting' | 'active' | 'paused' | 'ended';
  elapsedSeconds: number;
  activeSince: string | null;
}

function formatElapsedTime(totalSeconds: number) {
  const safeSeconds = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(safeSeconds / 3600);
  const minutes = Math.floor((safeSeconds % 3600) / 60);
  const seconds = safeSeconds % 60;
  return [hours, minutes, seconds]
    .map((value) => String(value).padStart(2, '0'))
    .join(':');
}

function RideElapsedTimer({
  status,
  elapsedSeconds,
  activeSince,
}: RideElapsedTimerProps) {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (status !== 'active' || !activeSince) return;
    setNow(Date.now());
    const interval = window.setInterval(() => {
      setNow(Date.now());
    }, 1000);
    return () => window.clearInterval(interval);
  }, [status, activeSince]);

  const totalSeconds =
    elapsedSeconds +
    (status === 'active' && activeSince
      ? Math.max(0, Math.floor((now - new Date(activeSince).getTime()) / 1000))
      : 0);

  return (
    <p className="mt-0.5 font-mono text-xl font-bold tabular-nums text-charcoal" aria-live="off">
      {formatElapsedTime(totalSeconds)}
    </p>
  );
}

export default memo(RideElapsedTimer);
