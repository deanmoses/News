<!--
  @component

  The site's name as one long block of two colours: the app's own icon, whose M is the name's first letter, run together
  with the rest of the name in the icon's colours reversed. It is the same in light and dark mode
-->
<h1 aria-label="Mo News">
    <img alt="" src="/icon.svg" />
    <span aria-hidden="true">o News</span>
</h1>

<style>
    /* Everything but the font's size is in em, so that the name keeps its proportions as it shrinks to fit a phone. */
    h1 {
        display: flex;
        margin: 0;
        font-family: var(--serif);
        font-size: clamp(2.75rem, 14vw, 4.5rem); /* the one text larger than the app's sizes: it is a logo */
        font-weight: 500;
        line-height: 1.333;
        white-space: nowrap;
    }

    img {
        display: block;
        width: 1.333em;
        height: 1.333em;
    }

    span {
        padding: 0 0.28em 0 0.11em;
        background: var(--navy);
        color: var(--cream);
    }
</style>
