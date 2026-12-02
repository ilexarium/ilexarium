/**
 * Names shown as images, played as video or audio in the preview (the server checks the bytes);
 * everything else as text.
 */
export const PREVIEW_IMAGE_NAME = /\.(png|jpe?g|gif|webp)$/i;
export const PREVIEW_VIDEO_NAME = /\.(mp4|m4v|mov|webm|mkv|ogv)$/i;
export const PREVIEW_AUDIO_NAME = /\.(mp3|m4a|aac|wav|flac|ogg|oga|opus)$/i;
