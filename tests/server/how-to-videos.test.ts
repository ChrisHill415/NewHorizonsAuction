import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HOW_TO_VIDEOS, SIGN_UP_VIDEO_IDS, videoSource } from '../../lib/how-to-videos';

test('every common YouTube link plays in the page', () => {
  for (const url of [
    'https://youtu.be/abc123XYZ_0', 'https://youtu.be/abc123XYZ_0?si=share', 'https://www.youtube.com/watch?v=abc123XYZ_0&t=5',
    'https://m.youtube.com/watch?v=abc123XYZ_0', 'https://youtube.com/shorts/abc123XYZ_0', ' https://www.youtube.com/embed/abc123XYZ_0 ',
  ]) assert.deepEqual(videoSource(url), { kind: 'youtube', src: 'https://www.youtube-nocookie.com/embed/abc123XYZ_0?rel=0' }, url);
});

test('video files play, other sites become links, and unusable values show coming soon', () => {
  assert.equal(videoSource('/videos/register.mp4')?.kind, 'file');
  assert.equal(videoSource('https://www.loom.com/share/123')?.kind, 'link');
  for (const url of ['', '  ', 'soon', 'http://example.com/a.mp4', 'javascript:alert(1)', '//evil.com/a.mp4']) assert.equal(videoSource(url), null, url);
});

test('the sign up page only asks for videos that exist', () => {
  for (const id of SIGN_UP_VIDEO_IDS) assert.ok(HOW_TO_VIDEOS.some(video => video.id === id), id);
});
