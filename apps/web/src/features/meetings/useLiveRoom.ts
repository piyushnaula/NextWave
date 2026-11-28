import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { LocalParticipant, Participant, RemoteTrack, Room, Track } from 'livekit-client';
import { MediaKind, mediaErrorMessage } from './mediaErrors';

export interface ParticipantView {
  identity: string;
  name: string;
  isLocal: boolean;
  camera: Track | null;
  screen: Track | null;
  micOn: boolean;
  camOn: boolean;
  speaking: boolean;
  role: string | null;
}

export type ConnStatus =
  'idle' | 'connecting' | 'connected' | 'reconnecting' | 'disconnected' | 'failed';

const MIC_SOURCE = 2; // livekit TrackSource.MICROPHONE

// The SDK (~580 KB) is fetched as soon as the room page opens, in parallel with the join token,
// instead of after it (one less round trip before the call starts).
let sdk: Promise<typeof import('livekit-client')> | null = null;
const loadSdk = () => (sdk ??= import('livekit-client'));

/** Runs a camera / mic / screen action; failures become a sentence the person can act on. */
async function media(kind: MediaKind, action: () => Promise<unknown>) {
  try {
    await action();
  } catch (e) {
    const message = mediaErrorMessage(e, kind);
    if (message) throw new Error(message);
  }
}

/**
 * Connects to the LiveKit room with our server-issued token and re-derives a plain view of the
 * participants on every room event. The SDK is imported lazily so it only loads on this route.
 */
export function useLiveRoom(conn: { url: string; token: string; attempt?: number } | null) {
  const roomRef = useRef<Room | null>(null);
  const [status, setStatus] = useState<ConnStatus>('idle');
  const [error, setError] = useState<string | null>(null);
  const [reason, setReason] = useState<string | null>(null);
  const [ver, setVer] = useState(0);
  const bump = useCallback(() => setVer((v) => v + 1), []);

  useEffect(() => void loadSdk(), []);

  useEffect(() => {
    if (!conn) return;
    let room: Room | null = null;
    let cancelled = false;
    // Remote audio plays from elements in a container this hook owns. It used to be a div the
    // page rendered once status was 'connected' - but LiveKit hands over the tracks of people
    // already talking while it connects, before that div existed, so a late joiner heard nobody.
    const audio = document.createElement('div');
    audio.hidden = true;
    audio.dataset.livekitAudio = '';
    document.body.appendChild(audio);
    // A room whose effect was cleaned up (StrictMode double mount, a new token) must not write
    // state any more: its late 'Disconnected' would otherwise mark the new room as dropped.
    const live =
      <A extends unknown[]>(fn: (...a: A) => void) =>
      (...a: A) => {
        if (!cancelled) fn(...a);
      };
    const tick = live(bump);
    setStatus('connecting');
    setError(null);
    setReason(null);
    void (async () => {
      const lk = await loadSdk();
      // Cleaned up while the SDK was loading: do not open a connection nobody will close.
      if (cancelled) return;
      room = new lk.Room({
        adaptiveStream: true,
        dynacast: true,
        // A class is many small tiles: 540p capture with 180p/360p simulcast layers keeps student
        // laptops, campus Wi-Fi and the media server light. Screen share favours sharp text over
        // motion (1080p at 15 fps).
        videoCaptureDefaults: { resolution: lk.VideoPresets.h540.resolution },
        publishDefaults: {
          videoSimulcastLayers: [lk.VideoPresets.h180, lk.VideoPresets.h360],
          screenShareEncoding: lk.ScreenSharePresets.h1080fps15.encoding,
        },
      });
      roomRef.current = room;
      const E = lk.RoomEvent;
      room
        .on(E.ParticipantConnected, tick)
        .on(E.ParticipantDisconnected, tick)
        .on(E.TrackSubscribed, (track: RemoteTrack) => {
          if (cancelled) return;
          if (track.kind === 'audio') audio.appendChild(track.attach());
          bump();
        })
        .on(E.TrackUnsubscribed, (track: RemoteTrack) => {
          // Always release the elements, also for a cancelled room (its disconnect lands here).
          track.detach().forEach((el) => el.remove());
          tick();
        })
        .on(E.TrackMuted, tick)
        .on(E.TrackUnmuted, tick)
        .on(E.LocalTrackPublished, tick)
        .on(E.LocalTrackUnpublished, tick)
        .on(E.ActiveSpeakersChanged, tick)
        .on(E.ParticipantPermissionsChanged, tick)
        .on(E.AudioPlaybackStatusChanged, tick)
        .on(
          E.Reconnecting,
          live(() => setStatus('reconnecting')),
        )
        .on(
          E.Reconnected,
          live(() => setStatus('connected')),
        )
        .on(
          E.Disconnected,
          live((r?: number) => {
            setStatus('disconnected');
            setReason(r != null ? (lk.DisconnectReason[r] ?? String(r)) : null);
          }),
        );
      await room.connect(conn.url, conn.token);
      if (cancelled) return void room.disconnect();
      setStatus('connected');
      bump();
    })().catch((e: Error) => {
      if (cancelled) return;
      setStatus('failed');
      setError(e.message || 'Could not reach the video service.');
    });
    return () => {
      cancelled = true;
      void room?.disconnect();
      roomRef.current = null;
      // Whatever TrackUnsubscribed did not get to: the audio elements go with their container.
      audio.remove();
    };
    // `attempt` lets the page ask for a new connection even if the server returned the same token.
  }, [conn?.token, conn?.url, conn?.attempt, bump]); // eslint-disable-line react-hooks/exhaustive-deps

  const participants: ParticipantView[] = useMemo(() => {
    const room = roomRef.current;
    if (!room || status === 'idle') return [];
    const view = (p: Participant, isLocal: boolean): ParticipantView => {
      const cam = p.getTrackPublication('camera' as Track.Source);
      const scr = p.getTrackPublication('screen_share' as Track.Source);
      let role: string | null = null;
      try {
        role = p.metadata ? ((JSON.parse(p.metadata) as { role?: string }).role ?? null) : null;
      } catch {
        role = null;
      }
      return {
        identity: p.identity,
        name: p.name || p.identity,
        isLocal,
        camera: cam && !cam.isMuted ? (cam.track ?? null) : null,
        screen: scr && !scr.isMuted ? (scr.track ?? null) : null,
        micOn: p.isMicrophoneEnabled,
        camOn: p.isCameraEnabled,
        speaking: p.isSpeaking,
        role,
      };
    };
    return [
      view(room.localParticipant, true),
      ...[...room.remoteParticipants.values()].map((p) => view(p, false)),
    ];
  }, [ver, status]); // eslint-disable-line react-hooks/exhaustive-deps

  const local = (): LocalParticipant | null => roomRef.current?.localParticipant ?? null;
  const micPermitted = (() => {
    const perm = roomRef.current?.localParticipant.permissions;
    if (!perm || !perm.canPublishSources?.length) return true;
    return perm.canPublishSources.includes(MIC_SOURCE as never);
  })();

  return {
    status,
    error,
    reason,
    participants,
    micPermitted,
    canPlayAudio: roomRef.current?.canPlaybackAudio ?? true,
    startAudio: () => roomRef.current?.startAudio(),
    setMic: async (on: boolean) => {
      await media('microphone', async () => local()?.setMicrophoneEnabled(on)).finally(bump);
    },
    setCamera: async (on: boolean) => {
      await media('camera', async () => local()?.setCameraEnabled(on)).finally(bump);
    },
    setScreen: async (on: boolean) => {
      await media('screen', async () => local()?.setScreenShareEnabled(on, { audio: false })).finally(bump);
    },
    leave: () => roomRef.current?.disconnect(),
  };
}
