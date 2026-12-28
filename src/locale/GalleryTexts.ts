export type GalleryText = {
    /** [plain] The display name of the gallery category */
    name: string;
    /** [plain] A short description of the kinds of projects in this gallery category */
    description: string;
};

export type GalleryTexts = {
    /** Interactive games with words and symbols */
    games: GalleryText;
    /** Visualizations of and via text */
    visualizations: GalleryText;
    /** Examples of movement and collisions */
    motion: GalleryText;
    /** Songs, instruments, and typography driven by music */
    music: GalleryText;
    /** Projects using volume, pitch, and video as input, and speech as output */
    av: GalleryText;
    /** Projects that use a BBC micro:bit's buttons, tilt, gestures, and lights */
    microbit: GalleryText;
    /** Simple utilities and applications */
    tools: GalleryText;
    /** Interactive stories and narratives */
    stories: GalleryText;
};
