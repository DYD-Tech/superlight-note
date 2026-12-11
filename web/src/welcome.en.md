---
type: Quick guide
tags:
  - Markdown
  - Getting started
---

# Welcome to Superlight Note

Superlight Note is a Markdown notebook. Jot down an idea, sort your notes into folders, find them by name, or link related notes.

**Go ahead and edit this note.** Change one of the tasks below to something you want to do today, then click its checkbox. Markdown uses a few plain-text symbols for formatting. After editing a line, move the cursor away to see the formatted result.

## Start with three basics

- **Bold**: Put two asterisks on each side, like `**important**`. One asterisk on each side makes it *italic*.
- **Lists**: Start a line with `-` and a space. For a numbered list, start with `1. `.
- **Tasks**: Start a line with `- [ ]` and a space. Try checking a box below.

- [ ] Write down today’s top priority
- [ ] Give an idea a heading
- [x] Open this example note

Hover over a task or tap it on a touchscreen, then drag the six-dot handle on the left to reorder it.

## Headings

Start a line with `#` and a space for a level-one heading. Add more `#` signs for lower levels, up to six. Seven won’t make a heading.

# Level-one heading
## Level-two heading
###### Level-six heading (the deepest level)

For level one or two, you can also put `===` or `---` on the line directly below the title. Keep the title on one line with no blank line before the underline.

Level-one heading (`===` below the text, same as `# Level one`)
===

Level-two heading (`---` below the text, same as `## Level two`)
---

## Paragraphs and line breaks

Leave a blank line between paragraphs. In Markdown, a single newline within a paragraph is a soft break. For a hard break, add two spaces at the end of the line before pressing Enter. The editor keeps the line breaks you type visible as you work.

First line (with two trailing spaces)  
Second line (still the same paragraph)

## Emphasis and inline formatting

*Italic*, _italic_, **bold**, __bold__, ***bold and italic***, ~~strikethrough~~, and ==highlight==.

Asterisks are a good default for emphasis. An underscore inside a word, as in `unusual_text_here`, doesn’t make the word italic.

## Links

- **Web links**: Write `[link text](url)`, as in [DYD Lab](https://dydlab.com/).
- **Links with titles**: Add a title in quotes after the URL, as in [DYD Lab](https://dydlab.com/ "Open DYD Lab").
- **Reference links**: Write `[DYD Lab][home]` and define the address at the end of the note. The editor recognizes [this reference link][home] but doesn’t open it on click.
- **Automatic links**: Put a URL in angle brackets, like <https://dydlab.com/>, or paste it as plain text: https://dydlab.com/. For email, you can write `<mailto:hi@example.com>`.
- **Note links**: Use `[[Note name]]` to link to a note, or `[[Folder/Note name]]` if it’s in a folder. Open **Note links** in **Examples** and follow the link back here. When **Backlinks** appears under **Properties**, it takes you back to the example.

Web links open in a new tab; note links open the linked note. To edit a link, click elsewhere on its line to reveal the Markdown.

## Images

Write `![Image description](image-url)` to insert an image. You can add a title in quotes after the URL, just as with a web link. Reference-style images such as `![Image description][photo]` stay as text in the current editor.

![A sample photo](https://picsum.photos/seed/superlight/1200/675 "Sample photo")

An image on its own line shrinks to fit the note without stretching smaller images. Images can also sit inside a sentence, like this ![small inline image](https://picsum.photos/seed/dot/48/48).

If an image can’t load, you’ll see its description instead. To change the URL, click the image or placeholder, then choose **Edit**.

## Lists and tasks

Start a bulleted list with `-`, `+`, or `*`. Use the same marker for items in one list. Indent a nested item to line up with the parent item’s text.

- One item
- Another item
  - Indent two spaces for a subitem
    - Go one level deeper

A numbered list can start at any number. This one starts at `3.`. Leave a blank line between items to space them out.

3. Collect what you want to keep

4. Sort it by topic
   1. Numbered lists can nest too

Use `- [ ]` for an open task and `- [x]` for a completed one. Clicking a checkbox updates the Markdown in the note. Try it on the checklist near the top.

You can add a quote or a code block to a list item. Indent the extra lines to the start of the item’s text:

- Add a quote and a code block to this item:

  > Capture it first. Sort it out later.

  ```text
  Idea → Note → Next step
  ```

## Quotes

Start a line with `>` and a space. Quotes can contain other quotes or even a list.

> Keep a line you want to come back to.
>
> > Add a quote within the quote.
>
> - Note the source
> - Add a thought of your own

## Code

Wrap a short snippet in backticks, like `hello()`. If the snippet itself contains a backtick, use two on each side: `` a ` b ``.

For a code block, put three backticks or three tildes on a line before and after the code. You can name the language on the opening line, for example `js`. An indent of four spaces also works in Markdown, but fences are easier to spot.

```js
const notes = ['Today’s ideas', 'Reading list'];
console.log(notes.length);
```

## Tables

Use pipes to separate columns and hyphens under the header. Colons set alignment: `:---` for left, `:---:` for center, and `---:` for right. Use the same number of columns on each row, and leave a blank line after the table.

| What to keep | Format | Example |
| :--- | :---: | ---: |
| Things to do | Checklist | **Buy coffee** |
| A page to revisit | Link | `dydlab.com` |

## Dividers

Put `---`, `***`, or `___` on a line of its own to draw a divider. With `---`, leave a blank line above it so it doesn’t turn the previous line into a level-two heading.

---

## Escapes and entities

To write a formatting character as plain text, put a backslash in front of it: \*, \#, or \\. For example, `\*` keeps an asterisk from starting italic text.

Markdown also lets you write `&amp;` for `&`, or `&#65;` for `A`. The live editor may still show the entity as typed.

## HTML and other extensions

Raw HTML doesn’t turn into page elements. For example:

<b>These tags won’t make this line bold</b>

- **Footnotes** (`Text[^1]` and `[^1]: Note`), **math** (`$a+b$` or `$$c$$`), and **definition lists** (a term followed by a line starting with `: `) don’t get special formatting. Use a paragraph or a list instead.
- **Front matter**: Wrap YAML in `---` at the top of the file to store details like type and tags. Open **Properties** under the title and select **View YAML** to try changing a value. TOML wrapped in `+++` is also shown separately. Neither changes your note settings.
- **Image sizes**: `<img width="…">` won’t render an image. Use Markdown image syntax; the image and the note’s width determine how large it appears.

## Write your first note

Keep writing here, or choose **New note** to start a separate one.

[home]: https://dydlab.com/ "DYD Lab"
[photo]: https://picsum.photos/seed/superlight/1200/675
