# Third-party notices

## Fonts (SIL Open Font License 1.1)

The following fonts are bundled (subset) in `compose-app/composeApp/src/commonMain/composeResources/files/`.
They are licensed under the SIL Open Font License, Version 1.1 — full text in [`compose-app/OFL.txt`](compose-app/OFL.txt).

| Font | Copyright |
|---|---|
| Inter | Copyright 2016 The Inter Project Authors (https://github.com/rsms/inter) |
| Noto Sans Hebrew | Copyright 2022 The Noto Project Authors (https://github.com/notofonts/hebrew) |
| Noto Sans Math | Copyright 2022 The Noto Project Authors (https://github.com/notofonts/math) |
| Rubik | Copyright 2015 The Rubik Project Authors (https://github.com/googlefonts/rubik) |
| Frank Ruhl Libre | Copyright 2015 The Frank Ruhl Libre Project Authors (https://github.com/fontef/frankruhllibre) |
| JetBrains Mono | Copyright 2020 The JetBrains Mono Project Authors (https://github.com/JetBrains/JetBrainsMono) |

Subsetting changes glyph coverage only; the fonts are not renamed for distribution under a Reserved Font Name.

## Emoji (Twemoji, CC-BY 4.0)

Emoji are rendered with Twemoji graphics, compiled into COLRv0 font chunks in
`compose-app/composeApp/src/commonMain/composeResources/files/emoji/` (see `compose-app/tools/fonts/build_emoji.py`).

- Graphics: Twemoji 17.0.3 (https://github.com/jdecked/twemoji), Copyright 2014–2021 Twitter, Inc and
  Copyright 2022–present Jason Sofonia, Justine De Caires and other contributors, licensed under
  [CC-BY 4.0](https://creativecommons.org/licenses/by/4.0/).
- Changes: the SVGs were converted to font outlines with nanoemoji, and the font was split into chunks with
  rebuilt character maps and ligature tables. The artwork itself is unchanged.

## Icons (Apache License 2.0)

The app's interface icons (`compose-app/composeApp/src/webMain/kotlin/studio/xpost/ui/AppIcons.kt`) use path data
from Google's Material Icons, "Round" style (https://github.com/google/material-design-icons), licensed under the
[Apache License 2.0](https://www.apache.org/licenses/LICENSE-2.0). Only the icons the app uses are included.

## Data

Post data is fetched at runtime from public, unauthenticated endpoints (FxTwitter, vxTwitter, X syndication).
Posts, avatars and media remain the property of their respective authors.
