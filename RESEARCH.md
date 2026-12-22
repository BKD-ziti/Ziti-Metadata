# What metadata does for a social video

Research behind Ziti Metadata, collected December 2026. The question was simple: when you export from CapCut (or a capture app) and upload to Instagram, TikTok or YouTube, does the metadata inside the file change how the video performs?

The honest answer is more useful than the hopeful one, so it comes first.

## The short version

1. **No platform says device metadata affects ranking.** We found no official statement, leak or credible test showing that an "iPhone 16 Pro" tag earns more reach than an empty one. Platforms re-encode every upload, and most container tags don't survive. Ranking is driven by what viewers do: watch time, rewatches, shares, follows.
2. **Originality does affect ranking, and platforms check for it.** Instagram stops recommending accounts that mostly repost. TikTok keeps unoriginal re-uploads out of For You. A file that carries another account's download tag is evidence against you, whatever it says about cameras.
3. **A few tags change what viewers see.** CapCut's export record is what puts the "CapCut · Try this template" link on TikTok. C2PA and IPTC AI tags trigger "AI info" and "AI-generated" labels. YouTube's "Captured with a camera" label comes from C2PA too.
4. **Export quality matters more than any tag.** The platform's re-encode starts from your file. Clean 1080×1920, a constant frame rate and enough bitrate give it the best starting point.
5. **True metadata is still worth writing.** It keeps your archive sorted by when things happened, carries your name and copyright with the file, and stops a client's copy from saying "Lavf60.16.100" where your studio's name should be.

The tool is built around those five points. It removes the editor's fingerprints, writes true details (ideally copied from the original clip), leaves AI disclosure alone unless you choose otherwise, and checks the export settings that actually move quality.

---

## 1. Does device metadata affect reach?

We looked for any of three kinds of evidence: platform documentation, statements from platform leaders, and published tests. We found none that ties device or software tags to distribution.

- TikTok's own explainer groups its For You signals into user interactions, video information (captions, sounds, hashtags) and device and account settings. The last group means the *viewer's* language, country and phone, not the camera that filmed the video, and TikTok says it carries lower weight.
- In January 2025 Mosseri named watch time, likes and sends as the signals that matter most on Instagram, and suggested tracking likes and sends per reach. File metadata wasn't mentioned.
- Most "metadata boosts reach" claims come from vendors selling metadata tools. Some claim, for example, that Instagram recognises and penalises TikTok watermarks. None of them share a method or data.

What platforms do with the file is better documented. Uploads are re-encoded for delivery, and secondary tests report that most container and EXIF metadata is dropped. Meta's own engineering blog shows that some metadata is carried through on purpose: HDR and Dolby Vision metadata from iPhone video had to be supported end to end. So "everything is stripped" isn't quite right either. The useful conclusion is that platforms read **specific** fields for specific features, not a general "device score".

**What this means:** writing a fake device tag is very unlikely to help, and it costs you the archive value of a true one. If you want device and date details on an export, copy them from the clip you actually filmed. The tool's "Start from the original clip" does exactly that.

## 2. What platforms do read from a file

| Field in the file | Who reads it | What happens |
|---|---|---|
| CapCut export record (JSON stored in `com.apple.quicktime.artwork`) | TikTok | Adds the "CapCut · Try this template" link to the post. We found no evidence that the link changes reach, only CapCut's own marketing claims. |
| C2PA Content Credentials | TikTok, YouTube, LinkedIn | TikTok auto-labels AI content from C2PA (since May 2024) and added invisible watermarks to C2PA-tagged uploads in late 2025. YouTube shows "Captured with a camera" for unedited C2PA 2.1+ footage. |
| IPTC `DigitalSourceType` in XMP | Instagram, Facebook | Triggers the "AI info" label (renamed from "Made with AI" in July 2024). According to IPTC, Instagram reads this field but not C2PA. LinkedIn does the reverse. |
| Capture date and location | Instagram (in the app, before upload) | Instagram's camera-roll suggestions use when and where clips were taken. That shapes what it suggests you post, not how the post is ranked. |
| File name | YouTube (browser upload) | The title field starts as the file name. Widely reported. We couldn't find an official help page that says so. |

**Removing AI tags.** Stripping C2PA or IPTC tags can remove an automatic label. It does not remove the disclosure requirement. TikTok and Meta both require creators to label realistic AI content themselves. Meta and TikTok also use invisible watermarks that survive metadata removal. The tool keeps provenance records by default and explains why before letting you remove them.

## 3. Originality is the signal that matters

- **Instagram, 2022:** Mosseri announced that original content would be valued over reposts. Reposted Reels would be labelled or replaced with the original, and aggregator accounts would be removed from recommendations.
- **Instagram, April 2026:** the policy expanded to photos and carousels. Reports describe Instagram looking at an account's output over a month: if most of it is reposted without meaningful changes, the account effectively disappears from Explore and other recommendation surfaces.
- **TikTok:** the Community Guidelines (Integrity & Authenticity) make "unoriginal or reproduced content that does not have any new or creative changes" ineligible for the For You feed. Secondary sources describe stricter enforcement from September 2025. We found no TikTok text confirming the specifics.
- **Instagram Edits:** in 2025 Mosseri said Reels made in Meta's Edits app get "a little bit" of a reach boost, "not going to be something that's going to be around forever". He also warned: "Do not just use Edits to try to pass through content because we can check for that." We found no later statement confirming or ending the boost.

**What this means:** the tags that hurt are the ones that say "this was downloaded from somewhere else". A 2025 digital-forensics study lists `comment`, `vid_md5`, `encoder`, `aigc_info` and `software` as markers that a file passed through TikTok or Douyin. Downloaded TikToks commonly carry a comment of the form `vid:…`. The tool detects that pattern, but we couldn't confirm the exact format against a primary source. Removing these tags from your own downloaded video is housekeeping. Removing them from someone else's video is not something this tool is meant for, and it wouldn't work anyway: platforms match the picture and sound, not the tags.

## 4. Export settings that do matter

| | Instagram Reels | TikTok | YouTube Shorts |
|---|---|---|---|
| Shape | 9:16 (accepts 1.91:1 to 9:16) | 9:16 | Vertical or square |
| Resolution | 1080×1920 recommended, 720 px minimum | 1080×1920 | 1080×1920 |
| Frame rate | 30 fps minimum | 30–60 fps typical | 30 or 60 fps |
| Length | Up to 3 minutes for Reels | Uploads up to 60 minutes | Up to 3 minutes (since 15 October 2024) |
| Codec | H.264 + AAC is the safe choice | H.264 + AAC | H.264 + AAC |

Sources disagree on bitrate, and no platform publishes an official figure for uploads. Third-party guides range from about 6 Mbps to 15 Mbps for 1080p. The tool warns below 6 Mbps for 1080p (3 Mbps below that), because the platform compresses every upload again, and a thin file has less to lose.

**Constant frame rate.** Phone footage and some editors produce variable frame rate (VFR). Several guides link VFR to stutter and audio drift after a platform re-encode. Export at a constant 30 or 60 fps.

**HDR.** Instagram and Facebook historically dropped HDR metadata from iPhone video, which made uploads look flat or blown out. Instagram for iOS added Dolby Vision support in November 2025, with other Meta apps "to follow". Unless you've tested HDR on the target platform, export SDR (Rec. 709). The tool flags HLG, PQ and Dolby Vision files.

None of these can be fixed by editing metadata. Changing them means re-encoding, which this tool deliberately never does. They belong in your CapCut export settings, so the "Check" panel reports them instead.

## 5. What editors write into a file

What the tool found in a CapCut-style export, and what it does with each item:

| Tell | Where it lives | Default action |
|---|---|---|
| CapCut export record (app, version, OS, export ID) | `com.apple.quicktime.artwork` | Removed |
| ByteDance pipeline tags (`te_is_reencode`, `vid_md5`, `aigc_info`…) | QuickTime keys / user data | Removed |
| TikTok download comment (`vid:…`) | `comment` | Removed |
| `Lavf…` encoder tag | `encoder` / `©too` | Removed |
| x264 / x265 settings text | Inside the first video frame (SEI) | Blanked with spaces. The picture is unchanged and the decoded frames are identical. |
| FFmpeg track names ("VideoHandler", "SoundHandler") | Track handler | Renamed to what the phone writes ("Core Media Video" on iPhone) |
| Compressor name ("Lavc60.31.102 libx264") | Video sample description | Set to "H.264" / "HEVC" |
| Zero or 1970 creation date | Movie and track headers | Set to the date you choose |
| GPS location | `com.apple.quicktime.location.ISO6709` / `©xyz` | Removed unless you set one |
| C2PA / XMP provenance | Top-level `uuid` boxes | Kept |

The CapCut marker list builds on [RemoveCapCutMeta](https://github.com/santiiturriaga/RemoveCapCutMeta) (MIT), an independent cleaner with the same lossless approach.

**Capture apps.** We couldn't identify "monger viewer". If it's the Meta AI app (formerly Meta View) for Ray-Ban Meta glasses: Meta says the glasses save MP4 when paired with Android and HEVC when paired with iOS. We found no documentation of what metadata those files carry. Load one into the tool and the "Every tag in the file" list will show exactly what's there.

## 6. How the tool rewrites a file

- **Nothing is uploaded.** The file is read inside the browser tab with `Blob` slices. Only the movie header (`moov`, usually well under 1 MB) is loaded into memory, so multi-gigabyte files work on a phone.
- **No re-encoding.** Audio and video data are copied byte for byte. After every save, the tool re-opens the output and compares sample counts, byte totals and sampled chunks against the input before offering the download.
- **Written the way phones write it.** Apple-style QuickTime keys for iPhone devices, `©`-atoms and iTunes-style tags for Android, or all three. Track names and compressor names match the device family.
- **Edge cases handled:** movie header at the end of the file (with optional "fast start"), fragmented MP4, files over 4 GB (32-bit chunk offsets are upgraded to 64-bit when needed), HEVC, HLG and variable frame rate.

## 7. Recommendations

1. **Don't invent device details. Transplant them.** Load the clip you filmed as the "original clip", and the export gets its real camera, date and (optionally) place. True tags are the only ones that age well.
2. **Remove the CapCut record unless you want the template link.** If a post's template is part of the point (a trend, a tutorial), keep it. Otherwise it's an ad for CapCut on your video.
3. **Disclose AI yourself.** Keep provenance records on AI work. Removing them doesn't remove the obligation or the invisible watermarks.
4. **For Instagram, keep Edits tags if a file came from Edits.** The boost is small and temporary, but it's the one confirmed metadata-adjacent benefit.
5. **Spend the effort on the export.** 1080×1920, constant 30 or 60 fps, H.264, SDR, and a healthy bitrate.
6. **Name the file like a title before uploading to YouTube.** The tool suggests a file name from your title.
7. **Test instead of trusting myths, including this one.** If you want to know whether a tag matters for your audience, post comparable videos with and without it and compare retention, not views. Platforms change; a test on your own account is the only evidence that stays current.

## What we couldn't confirm

- The exact format of TikTok's download comment (`vid:…`).
- What metadata Ray-Ban Meta glasses and the Meta AI app write.
- Whether Instagram or TikTok read a video's creation date or GPS after upload. No source says they do.
- Whether the Edits boost is still active at the time of writing.
- Any official upload bitrate guidance.

## Sources

**Platform documentation and statements**
- [TikTok: Advancing AI transparency and literacy](https://newsroom.tiktok.com/advancing-ai-transparency-and-literacy) (C2PA auto-labelling, May 2024)
- [TikTok: More ways to spot, shape and understand AI-generated content](https://newsroom.tiktok.com/more-ways-to-spot-shape-and-understand-ai-generated-content) (invisible watermarks, late 2025)
- [TikTok Help: AI-generated content](https://support.tiktok.com/en/using-tiktok/creating-videos/ai-generated-content)
- [TikTok Community Guidelines: Integrity & Authenticity](https://www.tiktok.com/community-guidelines/en/integrity-authenticity/)
- [YouTube Help: "Captured with a camera" disclosure](https://support.google.com/youtube/answer/15446725)
- [YouTube Help: Upload videos](https://support.google.com/youtube/answer/57407)
- [YouTube Help: Upload defaults](https://support.google.com/youtube/answer/2660027)
- [TikTok: How TikTok recommends videos #ForYou](https://newsroom.tiktok.com/how-tiktok-recommends-videos-for-you/?lang=en)
- [Instagram: Instagram ranking explained](https://about.instagram.com/blog/announcements/instagram-ranking-explained)
- [Instagram Help: Reels resolution and size](https://help.instagram.com/1038071743007909)
- [Instagram Help: Permissions, access and data (camera roll metadata)](https://help.instagram.com/6232621926851479)
- [Meta Engineering: Enhancing HDR on Instagram for iOS with Dolby Vision](https://engineering.fb.com/2025/11/17/ios/enhancing-hdr-on-instagram-for-ios-with-dolby-vision/)
- [Meta: Guide to shooting POV with AI glasses](https://www.meta.com/ai-glasses/learn/guide-shooting-pov/)
- [Apple Developer: QuickTime metadata keys](https://developer.apple.com/documentation/quicktime-file-format/quicktime_metadata_keys)

**Reporting**
- [Social Media Today: Instagram shares algorithm insights for 2025 (watch time, likes, sends)](https://www.socialmediatoday.com/news/instagram-shares-algorithm-insights-2025/738034/)
- [TechCrunch: Instagram's ranking system will now recommend more original content (2022)](https://techcrunch.com/2022/04/20/instagram-ranking-system-recommend-original-content/)
- [PetaPixel: New Instagram policies target reposted content (April 2026)](https://petapixel.com/2026/04/30/new-instagram-policies-target-reposted-content/)
- [Tubefilter: Instagram removes aggregators from recommendations (April 2026)](https://tubefilter.com/2026/04/30/instagram-removes-algorithm-recommendations-repost-content-aggregator/)
- [Social Media Today: Mosseri on the Edits reach boost](https://www.socialmediatoday.com/news/instagram-chief-mosseri-says-edits-reach-boost-engagement-myths/757268/)
- [RouteNote: Using Edits will boost your Instagram reach](https://routenote.com/blog/using-edits-will-boost-your-instagram-reach-confirms-instagram-head/)
- [TechCrunch: Meta changes its label from "Made with AI" to "AI info" (2024)](https://techcrunch.com/2024/07/01/meta-changes-its-label-from-made-with-ai-to-ai-info-to-indicate-use-of-ai-in-photos/)
- [PetaPixel: What makes Instagram flag your photo as Made with AI](https://petapixel.com/2024/06/25/this-is-what-makes-instagram-flag-your-photo-as-made-with-ai/)
- [TechCrunch: TikTok's new guidelines (August 2025)](https://techcrunch.com/2025/08/15/tiktoks-new-guidelines-add-subtle-changes-for-live-creators-ai-content-and-more/)
- [IPTC news: social media and provenance metadata](https://iptc.org/news/tag/social-media/)

**Technical references**
- [RemoveCapCutMeta](https://github.com/santiiturriaga/RemoveCapCutMeta) (CapCut and ByteDance markers)
- [addpipe: Geolocation metadata in iOS and Android video files](https://blog.addpipe.com/geolocation-metadata-ios-android-video-files/)
- [vidIQ: YouTube Shorts size and dimensions](https://vidiq.com/blog/post/youtube-shorts-vertical-video/)

**Read with caution** (vendor or single-source claims, cited for context only)
- [betterview: TikTok watermarks and Instagram reach](https://betterview.nl/en/blog/instagram-reels-tiktok-watermark-bereik) (claims Instagram penalises TikTok watermarks; no method shared)
