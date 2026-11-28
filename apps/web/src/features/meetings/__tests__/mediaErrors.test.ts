import { disconnectMessage, isExpectedDisconnect, mediaErrorMessage } from '../mediaErrors';

const err = (name: string, message = '') => Object.assign(new Error(message), { name });

describe('mediaErrorMessage', () => {
  it('site block vs operating-system block', () => {
    expect(mediaErrorMessage(err('NotAllowedError', 'Permission denied'), 'camera', true)).toMatch(/blocked for this site/);
    expect(mediaErrorMessage(err('NotAllowedError', 'Permission denied by system'), 'microphone', true)).toMatch(/Windows: Settings › Privacy & security › Microphone/);
  });

  it('closing the screen picker is not an error; an OS block is', () => {
    expect(mediaErrorMessage(err('NotAllowedError', 'Permission denied'), 'screen', true)).toBeNull();
    expect(mediaErrorMessage(err('NotAllowedError', 'Permission denied by system'), 'screen', true)).toMatch(/screen recording/);
  });

  it('busy, missing, insecure page and host-controlled publishing', () => {
    expect(mediaErrorMessage(err('NotReadableError', 'Could not start video source'), 'camera', true)).toMatch(/busy: another app/);
    expect(mediaErrorMessage(err('NotFoundError'), 'camera', true)).toMatch(/No camera found/);
    expect(mediaErrorMessage(err('NotAllowedError'), 'camera', false)).toMatch(/https:\/\/ or http:\/\/localhost/);
    expect(mediaErrorMessage(new Error('insufficient permissions'), 'microphone', true)).toMatch(/host has not allowed your microphone/);
    expect(mediaErrorMessage(new Error('boom'), 'camera', true)).toBe('Could not use the camera: boom');
  });
});

describe('disconnect reasons', () => {
  it('leaving, being removed and the class ending are not a dropped connection', () => {
    for (const r of ['CLIENT_INITIATED', 'PARTICIPANT_REMOVED', 'ROOM_DELETED', 'ROOM_CLOSED'])
      expect(isExpectedDisconnect(r)).toBe(true);
    for (const r of ['DUPLICATE_IDENTITY', 'SERVER_SHUTDOWN', 'SIGNAL_CLOSE', 'UNKNOWN_REASON', null])
      expect(isExpectedDisconnect(r)).toBe(false);
  });

  it('says why in plain words, with a fallback for unknown reasons', () => {
    expect(disconnectMessage('DUPLICATE_IDENTITY')).toMatch(/another tab or device/);
    expect(disconnectMessage('SERVER_SHUTDOWN')).toMatch(/server restarted/);
    expect(disconnectMessage('SIGNAL_CLOSE')).toMatch(/could not be restored/);
    expect(disconnectMessage(null)).toMatch(/could not be restored/);
    expect(disconnectMessage('17')).toMatch(/could not be restored/);
  });
});
