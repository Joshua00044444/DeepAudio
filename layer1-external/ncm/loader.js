/**
 * NeteaseCloudMusicApi CJS → ESM 桥接
 * 该包为 CommonJS，使用 createRequire 兼容 ESM 项目
 */

import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const api = require('NeteaseCloudMusicApi');

export const {
  // 登录
  login_cellphone,
  login,
  login_qr_key,
  login_qr_create,
  login_qr_check,
  login_refresh,
  login_status,

  // 用户
  user_account,
  user_detail,
  user_playlist,
  user_record,
  user_level,
  user_binding,

  // 收藏/喜欢
  likelist,

  // 歌单
  playlist_detail,
  playlist_create,
  playlist_tracks,
  playlist_track_all,

  // 搜索
  search,
  cloudsearch,
  search_hot,
  search_suggest,
  artist_detail,

  // 歌曲
  song_url_v1,
  song_url,
  song_detail,
  lyric,
  simi_song,

  // 推荐
  recommend_songs,
  recommend_resource,
  personalized_playlist,
  daily_signin,

  // 评论
  comment_music,
} = api;
