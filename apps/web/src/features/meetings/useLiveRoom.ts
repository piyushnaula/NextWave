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
export function useLiveRoom(conn: { url: string; token: string } | null) {
  const roomRef = useRef<Room | null>(null);
  const audioBox = useRef<HTMLDivElement | null>(null);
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
    setStatus('connecting');
    void (async () => {
      const lk = await loadSdk();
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
        .on(E.ParticipantConnected, bump)
        .on(E.ParticipantDisconnected, bump)
        .on(E.TrackSubscribed, (track: RemoteTrack) => {
          if (track.kind === 'audio' && audioBox.current)
            audioBox.current.appendChild(track.attach());
          bump();
        })
        .on(E.TrackUnsubscribed, (track: RemoteTrack) => {
          track.detach().forEach((el) => el.remove());
          bump();
        })
        .on(E.TrackMuted, bump)
        .on(E.TrackUnmuted, bump)
        .on(E.LocalTrackPublished, bump)
        .on(E.LocalTrackUnpublished, bump)
        .on(E.ActiveSpeakersChanged, bump)
        .on(E.ParticipantPermissionsChanged, bump)
        .on(E.AudioPlaybackStatusChanged, bump)
        .on(E.Reconnecting, () => setStatus('reconnecting'))
        .on(E.Reconnected, () => setStatus('connected'))
        .on(E.Disconnected, (r?: number) => {
          setStatus('disconnected');
          setReason(r != null ? (lk.DisconnectReason[r] ?? String(r)) : null);
        });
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
    };
  }, [conn?.token, conn?.url, bump]); // eslint-disable-line react-hooks/exhaustive-deps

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
    audioBox,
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
