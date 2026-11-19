export interface Song {
  id: number;
  title: string;
  artist: string;
  youtube_url: string | null;
  file_path: string;
  duration_sec: number;
  play_count: number;
  created_at: string;
}

export interface Singer {
  id: number;
  name: string;
  created_at: string;
}

export interface QueueItemView {
  id: number;
  song_id: number;
  song_title: string;
  song_artist: string;
  singer_id: number;
  singer_name: string;
  key_shift: number;
  status: "queued" | "playing";
  position: number;
}
