# Sprout Learn

Study a course with Claude, and keep your progress between chats.

## Install

In claude.ai or the Claude desktop app, go to **Customize > Plugins > Add > Add marketplace**, enter `ArushNo1/sprout`, then add **Sprout Learn** from the list. In Claude Code:

```
/plugin install sprout-learn --marketplace ArushNo1/sprout
```

## Use it

Attach your syllabus, slides or exam guide and say something like "add this to Sprout as BSCI151 Unit 3 and start studying". Claude breaks the material into concepts and saves them. Each sitting, Sprout decides what to teach and which concepts are due for a recall, Claude teaches them in short bites and asks check questions, and Sprout records how you did. Say "study Bio" in any new chat to pick up where you left off, or "show my map" to see the course as a garden: one plant per concept, flowering once it has stuck.

After you add the plugin, open its **Connectors** tab, add the sprout-learn connector and sign in with Google. The teaching skill works on its own, but it needs the connector to save anything.

## Data

The connector sends Sprout's server your concept list for each course (names, short summaries, check questions and answer keys), the point scores Claude gives your answers, short notes Claude writes about what was hard or missing, and any study preferences you state. It stores those along with your Google name and email. It never receives your course files or the words of your answers, and it never calls an AI model.

## Privacy and support

[Privacy policy](https://github.com/ArushNo1/sprout/blob/main/PRIVACY.md). Questions or deletion requests: abodla@umd.edu
