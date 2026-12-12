// Every column pair that holds a stored photo: the file's ref and the provider that holds it.
// scripts/storage-migrate.js moves each kind to the active provider, and the admin dashboard
// counts what's left (api/admin.js). Add new stored files here. `pending` takes $1 = the active
// provider id; `owner` is the account the file belongs to (used in the new file's path).
const postOwner = "(select p.user_id from community_post p where p.id = community_post_media.post_id)";

export const KINDS = [
  {
    label: "check-in photo(s)", table: "habit_checkin", key: ["id"], owner: "user_id",
    ref: "proof", storage: "proof_storage", folder: "proof",
    // Null proof_storage = an old photo stored inline in `proof` (Postgres).
    pending: "proof_type = 'photo' and coalesce(proof_storage, 'postgres') <> $1",
  },
  {
    label: "clean check-in original(s)", table: "habit_checkin", key: ["id"], owner: "user_id",
    ref: "proof_original", storage: "proof_original_storage", folder: "original",
    pending: "proof_original is not null and proof_original_storage <> $1",
  },
  {
    label: "post photo(s)", table: "community_post_media", key: ["post_id", "position"], owner: postOwner,
    ref: "ref", storage: "storage", folder: "post",
    // Videos stay with the provider they were uploaded to: they're too big to copy as photos.
    pending: "kind = 'photo' and storage <> $1",
  },
  {
    label: "voice recording(s)", table: "community_post_media", key: ["post_id", "position"], owner: postOwner,
    ref: "ref", storage: "storage", folder: "audio", audio: true,
    pending: "kind = 'audio' and storage <> $1",
  },
  {
    label: "clean post original(s)", table: "community_post_media", key: ["post_id", "position"], owner: postOwner,
    ref: "original_ref", storage: "original_storage", folder: "original",
    pending: "original_ref is not null and original_storage <> $1",
  },
];
