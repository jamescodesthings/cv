# Assets

Static assets used by the website. During the build, everything in this folder is copied to the output directory under `/assets` and published, so a file nothing uses should not be kept here.

## Images

### profile.jpg

A headshot of James Macmillan at 320x320px, suitable for cropping to a circle. Used in the page header and the PDFs.

## Logo

The footer wordmark is the inline `src/templates/sections/logo.ejs`, so it follows the theme. The logo partial, `favicon.svg`, `favicon.ico` and `apple-touch-icon.png` are vendored from codesthings-resources `logo/` by `make sync-resources`. Edit them there, never here.

## Fonts

`fonts/` holds the self-hosted Oswald, Karla, Fira Mono and Major Mono Display files, loaded by the `@font-face` rules in `src/css/styles.css`.

## Icons

The icons on the page are drawn inline from `shared/icons/` by `src/templates/sections/icon.ejs`, and the technology logos come from the devicon font. Neither lives here.
