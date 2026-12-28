# Where the Bible text comes from

The text in `public/content/` is made by `scripts/import-bible.mjs` from the sources below. Nothing is typed or edited by hand: every correction is listed in that script, and the import stops if one no longer fits. `tests/content.test.ts` holds a fingerprint of each translation, so an accidental change fails the tests and stops the installers from being built.

| Translation | Source | Checked against |
| --- | --- | --- |
| King James Version, 1769 text | [farskipper/kjv](https://github.com/farskipper/kjv) (`verses-1769.json`); psalm titles from [eBible.org](https://ebible.org/details.php?id=eng-kjv2006) | eBible.org's KJV and the [CrossWire](https://www.crosswire.org/) KJV |
| American Standard Version, 1901 | [eBible.org](https://ebible.org/details.php?id=eng-asv) | two older copies (scrollmapper/bible_databases and seven1m/open-bibles) |
| Berean Standard Bible | the publisher's release 5.24, [BSB-publishing/bsb2usfm](https://github.com/BSB-publishing/bsb2usfm/releases/tag/v5.24) | the publisher's master text, [bereanbible.com/bsb.txt](https://bereanbible.com/bsb.txt), of 31 July 2026 |
| Tanakh, Jewish Publication Society, 1917 | [Sefaria](https://www.sefaria.org/), with some verses from scrollmapper/bible_databases | [Wikisource](https://en.wikisource.org/wiki/Bible_(Jewish_Publication_Society_1917)) and [eBible.org](https://ebible.org/details.php?id=engjps) |
| English Standard Version | fetched from [Crossway's ESV API](https://api.esv.org/) when it is read; never stored here | |

The first four are in the public domain in the United States. In the United Kingdom the Crown holds printing rights in the KJV.

## The check of 28 December 2026

Every verse was compared, word by word and then by punctuation. All books, chapters and verses are present and in order in every translation.

**KJV.** No wrong or missing words. Copies of the KJV differ in spelling, as printed editions do. Where both other editions agreed against ours, theirs is used: *theirs* for *their's*, *soap* for *sope*, *Rab-shakeh* for *Rabshakeh* and so on. What still differs from one of them is spelling (*Judaea, Judæa, Judea*; *En-dor, Endor*; *cannot, can not*; *instructors, instructers*), and the CrossWire copy used does not mark LORD in capitals.

**ASV.** Now taken directly from eBible.org, which corrects spacing, one missing colon (Song of Solomon 8:10) and about 170 verses' italics in the older copies. Two words differ between copies and have not been seen in print: Acts 4:28 *counsel* (older copies *council*) and Song of Solomon 1:5 *O* (older copies *Oh*). The bracket printed before "Selah" is left out, as are the Hebrew letters in Psalm 119 and the closing note of Habakkuk 3.

**BSB.** The earlier import was an older edition: the publisher has since revised about 1,000 verses. All 31,086 verses now read exactly as in the master text. Section headings, footnotes and cross-references are left out.

**Tanakh.** The earlier import had mistakes, now corrected:

- "he LORD" for "the LORD" 135 times, made by the import itself
- a second full stop after about 200 verses
- about 50 slips in the digital copies, such as *checks* for *cheeks* (Isaiah 50:6). They are listed as `JPS_FIXES` in the import script.

Copies of the Tanakh still differ in a few places that only a printed copy can settle. Ours reads:

- Psalm 47, title: *for* the sons of Korah (Wikisource: *of*)
- Psalm 55:2: *hear* me (Wikisource: *answer*)
- Zechariah 9:17: *goodness* (Wikisource: *goodliness*)
- Haggai 2:12: shall it *be* holy (Wikisource: *become*)
- eBible.org alone differs in Psalms 27:9, 69:10, 110:6, Isaiah 11:7 and Lamentations 4:8, and in small words elsewhere

The Tanakh's own Hebrew chapter and verse numbers are changed to the English ones, so a reference means the same text in every translation (Hebrew Bibles call Genesis 31:55 32:1).

To report a mistake in the text, give the translation and the verse; the correction belongs in `scripts/import-bible.mjs`, followed by `node scripts/import-bible.mjs` and the new fingerprint.
