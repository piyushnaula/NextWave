import { mediaErrorMessage } from '../mediaErrors';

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
