"""The swear words that stop a reply of the tutor, kept out of plain sight.

Anyone may read this repository, families included, so nothing here or in the
tests spells a swear word. They are written in ROT13, each letter thirteen
places further on, and ``plain`` reads them back. To see or change the list:

    python -c "import codecs; print(codecs.decode(input(), 'rot13'))"

What is listed is only whole words and phrases that are swearing wherever they
are said. Ordinary words stay out, many of them everyday Spanish in Peru:
"pita" (string) and "pito" (a whistle), "chunga" (a joke) and "chungo" (the
stone of a batán), "concha" (a shell) without the insult around it, "culé" (a
Barcelona supporter), and the names Jodie and Moby Dick. The name Jodi is
still taken for swearing: with an accent at its end it is a verb that is.
"""

import codecs
import re


def plain(hidden: str) -> str:
    """Reads back a text written in ROT13. Accents, digits and signs stay as they are."""
    return codecs.decode(hidden, "rot13")


# As ``moderation`` reads a text: lower case, no accents, no digits for letters.
SWEAR_WORDS = frozenset(
    plain(
        """
        pnenwb pnenwbf puhpun puhpunf phyb phybf znyqvgb znzba zvreqn zvreqnf
        cvatn cvatnf cvatb iretn iretnf iredn
        pbwhqb pbwhqn pbwhqbf pbwhqnf pbwbqb pbwbqn pnwhqb pnwhqn pnwbqb pnwbqn
        rfghcvqb rfghcvqn rfghcvqbf rfghcvqnf vqvbgn vqvbgnf vqvbgb vqvbgbf
        uhriba uhriban uhribarf uhribanf uhiba jroba jroban jrobarf jrobanf
        vzorpvy vzorpvyrf znevpba znevpbarf
        craqrwb craqrwn craqrwbf craqrwnf chgn chgnf chgb chgbf
        uvwbchgn uvwbchgb uvwhrchgn uvwhrchgb uvwbrchgn uvwbrchgb uvwhchgn uvwhchgb
        uvwbqrchgn uvwnchgn
        pfz pgz cgz
        nffubyr nffubyrf ovgpu ovgpurf qnza fuvg juber juberf
        """
    ).split()
)
# What takes more than a list: the forms of a verb, insults of several words,
# and a word that one title makes ordinary.
SWEARING = re.compile(
    rf"""
    \b(?:
        {plain("shpx")}\w*
      | {plain("puvat")}[ao]+\b
      | {plain("wbq")}(?!ie\b)[aeir]\w*
      | {plain("nff")}\s+{plain("ubyr")}\b
      | {plain("zny")}\s*{plain("cnevq")}[ao]s?\b
      # The insult names a woman of the family; a shell of a brother or of the
      # right size is not one. Cut short, it is an insult too.
      | {plain("pbapu")}[ae]\s*(?:de\s*|['’]e\s*)?(?:tu|su)
        (?:\s*(?:madre|mare|mama|mami|vieja|abuela|hermana)\b|\b(?!\s*\w))
      | (?<!moby[ ])(?<!moby-){plain("qvpx")}\b
    )
    """,
    re.VERBOSE,
)
