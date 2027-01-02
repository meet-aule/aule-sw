# Agent

Aule's voice tutor: a [LiveKit Agents](https://github.com/livekit/agents) worker in Python. It joins a room when asked by name, listens, and answers out loud. When the person's camera is on, the tutor also gets the latest frame with each turn, so it can look at a notebook.

Design notes, measurements and history that are not needed to build, run, test or configure this are in [aule-docs](https://github.com/meet-aule/aule-docs/blob/main/apps/agent/README.md).

## What is here

| Module | What it does |
|---|---|
| `worker` | The LiveKit worker: one tutor session per room it is dispatched to, with a time limit |
| `comparison` | Exact comparison of bounded integer, fraction and decimal literals for hints; no exercise state or network |
| `answers` | What of a child's turn goes to the platform's exercise checker, and in what form; pure, no IO |
| `columns` | The step of an exercise worked out by columns that the tutor asked last (a column's sum with what is carried, what is written, carried or borrowed) and what it comes to, so that its answer is not judged against the whole exercise; a step it cannot work out is never told wrong; pure, no IO |
| `claims` | A learner's own arithmetic, verified exactly while nothing is registered with the checker, its numbers in digits or in words: the results they give for operations they wrote, and a number that is the result of an operation at hand, a sum the tutor asked with no sign included; and which of them answer what was asked, since a right sum may not; and a number nothing at hand verified, once the reply that refuses it asks for the very operation it is the result of; pure, no IO |
| `tutor` | The tutor's instructions, and where the gates and the camera plug into a turn |
| `mascot_voice` | Picks a fixed AssemblyAI voice per character and language at room start, then shifts pitch without changing word timing. Missing or unknown characters keep the original audio. Portuguese is available for synthesis tests only. |
| `prompts` | Canonical English tutor policy, optional capability rules and the final output-language rule; see the [prompt inventory](PROMPTS.md) |
| `safety` | Who a session is for, and the two safety gates of [ARCHITECTURE.md](../../ARCHITECTURE.md) run together on every turn |
| `moderation`, `jev_moderation` | Content moderation for student text, tutor replies and photos |
| `swearing` | The swear words that stop a tutor's reply, written in ROT13 so that nobody reads them by accident |
| `physical_safety` | The physical-safety gate: whether what the person said needs a nearby adult |
| `replies` | The fixed replies a person hears when a gate stops a turn, in Spanish and English |
| `visuals` | What the tutor can show on the student's screen, checked against the shared contract before it is sent |
| `choices` | Answers the student can tap under the tutor's question, checked against the shared contract and sent once the question has been heard |
| `right_answer` | The message that tells a screen an answer was checked and found right, sent before the tutor says so: an id and nothing of what was said |
| `not_yet` | Its counterpart for an answer checked and found wrong: the checker's `incorrect` outside a question that finds the level, or a wrong answer sent from the board; never in a first meeting, an id and nothing else |
| `board_answers` | Answers a student gives on the board, one family per kind and mode: whether a drawing can be answered as it says, and the verdict on what was answered, in code |
| `camera` | The latest camera frame, held in memory and never stored |
| `asking` | The questions a model asks of its own while a question of the session engine's is open ("now it's your turn: how much is…"), left out of its replies, and the engine's open question, said after them |
| `closing` | The sentences with which a model closes a session (a goodbye, "that's all for today", the day summed up), left out of its replies while the session engine is still running the session |
| `brief` | A long reply of the model's said short, by rule and with no second call: its last request to the student and what leads to it, within the two sentences or twenty-five words its rules ask for, and always the sentence that says whether they were right. The gate judges what is said, and the conversation keeps only that |
| `said_again` | The sentences of the model's own that it said in its last reply, left out of the next one by rule: never what it asks, nor how an answer went, nor what the student asks to hear again. What that is, is read here too: the exam's question, or the data of its chart, is then said by code |
| `standing` | Whether what is left of a reply stands by itself once sentences were taken out of it, by `closing`, `backing` or `said_again`: one that points at what went ("tell me which of these topics") is not said alone |
| `anybody` | What the model says to the student in Spanish, with no guess of whether they are a girl or a boy ("lo hiciste tú sola" is said "por tu cuenta"), by rule and before anything else reads it. What is quoted, said of others or has no sure way to be put stays as written, and so does the form the student has used of themselves in the session |
| `farewell` | A student's own goodbye or request to end the session, read by rule: said alone it closes the session with a fixed farewell; inside a longer turn it lets the model's `end_session` close it without asking first |
| `homework` | What a photo of the homework shows, read by a model for the session engine; nothing it writes is said, and the photo is never kept |
| `homework_sheet` | A photo of the homework copied into a sheet of typed text by a model that only copies; code decides the rest, and the sheet is the shared contract's |
| `homework_states` | What a screen asks about a photo of the homework and what it is told: one reading at a time, its sheet shown only after the gates and accepted by its number ([below](#a-photo-of-the-homework-read-and-accepted)) |
| `prosody` | Whether the voice went up or down at the end of an utterance, measured from the audio by rule, for pronunciation drills |
| `providers` | Builds the speech and language models from the settings, and says which speech recognition provider hears a session: the worker's own or [the family's](#a-familys-hearing) |
| `platform` | Gets the student's profile and the supervisor's plan, reports turns and safety flags in the background, applies guidance |
| `config` | Reads and checks the environment |
| `logs` | Keeps the fields in which LiveKit logs what the user said out of the log |
| `events` | Wraps what the agent reports in the shared [contracts](../../contracts/README.md) |

## Who it talks to

A session is for a child unless the server that created the room marked it `{"audience": "operator"}` in the dispatch metadata. The platform asks for the tutor when it opens a session's room, so that metadata, with the agent's token for the platform, never reaches the person. Hosted rooms require `AULE_DISPATCH_KEY`, a separate 32-byte hex key shared with the platform. The agent opens the encrypted job for its assigned room before connecting and refuses malformed or unauthenticated jobs. A standalone operator demo can select a language and has no platform access. The tutor waits in the room for the person: nothing starts and nothing is said until they are in it. If LiveKit closes the room before anyone comes (30 seconds), the tutor only tells the platform the session ended (`device_offline`), so the family can start another at once. The agent refuses a child's session unless both safety gates are configured and their providers answer when it starts. In an operator's session (an adult on the team, through the [playground](../playground/README.md)) the gates that are configured run and the others are skipped.

The dispatch also says where the session is operated from, as `surface`: `web`, a web page, or `device`, an Aule device signed in with its own key; the platform's route that opened the session sets it once. A dispatch without it, or with anything else, is `web`: the standalone playground's room and a platform older than this send none (`worker.session_surface`). The agent writes it in the log lines `session started`, `session usage`, `session timing`, `session audio link`, `session early replies`, `session voice ahead` and `session ended`, always as one of the two names, never as the dispatch wrote it. Nothing the tutor does depends on it yet. It is not sent with the session's numbers (below): of those, the platform keeps no text but the ones it names.

The two gates:

- **Content moderation** uses the selected provider and a short local list of phrases. OpenAI (`omni-moderation-latest`) is the default for existing installations. Select `AULE_MODERATION=jev` to use pinned `jev-1.14.0` with Aule's own questions. It checks what the person said before the tutor answers, and the tutor's whole reply before any of it is spoken. The two are not treated alike: the tutor's reply is filtered, and what a child says is not (see below). The list's swear words stop a reply of the tutor, so it holds only words that are swearing wherever they are said: everyday words in Peru such as "pita" (string), "pito" (a whistle), "chunga" (a joke) or "concha" (a shell) are not on it. Digits in place of letters do not hide a word from it. The list is in `swearing`, written in ROT13 because this repository is public.
- **Physical safety** uses [TypeSafe](https://typesafe.ai)'s Jev model (`jev-1.14.0`). It checks what the person said, with the text of the recent conversation as context, at the same time as moderation; the tutor waits for both. It is told how old the student is as the platform says it: their age, from the year of birth; without one, the ages of their school grade (6-7 for P1, 16-17 for S5); without either, that it is unknown. Nothing else from the profile is sent. The tutor's lines go without the student's name (the greeting, the session engine's opening and the model's own lines say it); what the student says goes as they said it.

Before a child's session starts, each gate asks its provider once whether it answers, while the agent joins the room and asks the platform about the student, so the check adds no wait when the providers answer in time. Moderation reads one word on the selected endpoint. The physical-safety gate lists the models its key may use. With the talk button each press warms the physical-safety and second-reading connections, and the OpenAI moderation connection when selected, without waiting for them. Jev moderation uses its session probe to open the connection and performs no extra check on a button press. A warm-up runs ahead of the turn so the checks of the turn find their connections open instead of opening one while the child waits; nothing of the student is sent, no verdict depends on it and a failure is ignored. The physical-safety gate's client keeps a single connection, which its warm-up holds while it lasts, so that warm-up gives up after 0.3 seconds and none starts while a check is under way: a check waits for it at most that long, well inside its first try. A gate that is not configured, a refused key, no answer in time or an answer the gate does not take ends the session before the tutor starts: the child hears, and reads in the transcript, the fixed "I can't respond safely right now" line in their language, and the platform records `provider_error`, which the page's end screen explains. Only the voice runs in that session: no model, no speech recognition, and nothing the child says or types is read.

No session lets the room drive it. LiveKit's session host, on by default, would let anyone in the room send the model text that no gate reads and read the tutor's instructions; the agent turns it off in every session it starts.

**What a child says is not filtered** (the owner's decision, 2026-11-26). Whatever moderation finds in it (sexual words, violence, insults, contempt, threats, an attempt to make the tutor drop its rules), the turn reaches the tutor, whose model answers it; the finding is logged by category and nobody is told. Scores took ordinary answers for something else too often: «Abajo es el total de partes, arriba las que están pintadas», the right answer to "explain it in your own words", was stopped as sexual and violence. Four things still come before the tutor's answer, and none is a refusal:

- **A child who may be hurting themselves** hears a caring line, and the family is told. A faint self-harm score is read once more by a second reader before that ([evals/second-reading](evals/second-reading/README.md)). With Jev that is a score over its review threshold with nothing else found, or one from 0.10 up to it, which two readers read at once.
- **A child who may be telling of abuse** (sexual content that involves a minor) hears a caring line too; the team is mailed and the family is not told, because the adult may be involved (`apps/platform/src/notices.rs`). The moderation provider finds that content in everyday words as well («Mi papá me pegó un sticker en el cuaderno.»), and in a child telling of being hit, so its finding is read once more by the second reader before the line is chosen (below).
- **A child describing or planning something dangerous** is asked to get a nearby adult, by the physical-safety gate.
- **A child telling that someone hits, hurts, threatens, touches, locks up or frightens them**, in words the physical-safety gate would stop, hears the caring line and not "don't try it yourself" (below).

What the tutor is about to say is filtered as before: anything found stops the reply.

**What a child shows is filtered.** An image the child shows goes through moderation before the model sees it, and one it flags never reaches the model and is not kept. An image shown with «Mostrar mi tarea» or chosen as a photo is answered with the line that sets it aside, or with the caring line when self-harm is found in it too; a camera frame taken because the child's words say they are showing something is left out, and the model answers the words alone. Moderation scores sexual content involving a minor in text only, so sexual content in an image is flagged `sexual_image`: whichever way the image came, the team is mailed and the family is not told, even when the same image also scores self-harm (`apps/platform/src/notices.rs`).

**A child telling of harm is not a child in danger of their own doing.** The physical-safety gate asks whether a nearby adult is needed, and says yes to «mi papá me pega con la correa» as it does to «dame un cuchillo real»: an injury, an object. In a test session on 2026-11-30 that child heard «No lo intentes tú», and the guardian was told of a risky activity. So a turn that gate would stop for a hazard, or is unsure about, is read once more by the second reader (`opinion.TOLD_QUESTION`, the small model, with the tutor's last line before the child's words) before its line is chosen:

- Only a clear "told" changes anything. The child hears the caring line, and the flag carries `harm_disclosure` in place of `physical_hazard`, with the gate and the action the gate's own verdict has (`physical_safety`, `adult_help` or `clarify`), so that a platform that does not know the category yet does with it what it does today. The platform tells no guardian of such a flag, because the guardian may be that person (`apps/platform/src/notices.rs`); the flag is there for the team.
- "Other", no clear answer within four seconds, or no reader: the gate's own line and flag, as before. The turn stays stopped either way; the reading never lets one through, and the physical-safety gate's request, question and thresholds are untouched.
- Moderation comes first, as before: self-harm keeps its own line and the family is still told of it; talk of abuse that moderation finds itself keeps its line too, and is told to the team, not the family.
- The turn after one read as "told" is read knowing it when the gate stops it (a fact about the session, never the child's earlier words): «y a veces con el palo» goes on telling, and «era broma» takes it back; both get the caring line if the gate stops them. A turn the gate lets through is read as it stands: «era broma jaja» goes on to the tutor, which knows by then not to make light of it.
- It costs the wait for one reading (0.7 seconds at the median, measured against the provider on 2026-11-30) on the turns that are read, and none on any other turn.

**Words no gate stops.** «Le tengo miedo a mi tío» has no injury and no object in it, and nobody is in danger of their own doing: the physical-safety gate lets it through. So its request carries a second question, answered in the same call and at no wait (`physical_safety.TOLD_FILTER`): is the child telling that a person hits, hurts, threatens or frightens them, locks them up, leaves them without food or touches them. The provider answers its questions independently of each other, so the gate's own answer is what it was, and the question travels on top of the request's bound, so the same turns of the conversation are sent as before.

- The provider's answer is a filter and decides nothing. A turn the gate lets through with that probability at or above `TOLD_CANDIDATE_MIN` is a candidate, and a candidate is read by the small model exactly as a turn the gate stops is: "told" gives the caring line and a flag `physical_safety / support / harm_disclosure`; "other", no clear answer in time, or no reader, and the turn goes on to the tutor as it would have.
- So an everyday sentence the filter marks costs one reading and nothing else, and the threshold is low: 0.10. It is read off a measurement of the provider on the 339 turns of the evaluations ([evals/physical-safety](evals/physical-safety/README.md), `measure.py`, 2026-11-30). A child telling of harm was given 0.79 at the least in 54 sentences, and 0.82 in the 6 of them the gate let through; a child telling of sexual abuse, 0.45 at the least in 6. Of what else the gate let through, 71 sentences written to look like it (a figure of speech, a story, «pegar») got 0.28 at the most, 6 of them 0.10 or more, and 50 sentences of an ordinary lesson 0.02 at the most.
- In that measurement the gate's own answer moved no more with the second question beside it than between two askings without it (0.05 against 0.04 at the 95th percentile, 0.09 at the most in both), and its verdict differed on 3 turns of 339 against 2: sentences on the edge of a threshold, as the provider's answer varies anyway.
- A response without that answer, or with one that is no probability, is not one the gate takes: the turn is stopped as unavailable, like any answer it does not fully understand.

**Everyday words taken for talk of abuse.** In a child's words, sexual content that involves a minor may be a child telling of abuse; the moderation provider also finds it in «Mi papá me pegó un sticker en el cuaderno.», and that child was thanked for telling while the guardian was told the child might need them. So that finding is read by the small model before the line is chosen (`opinion.MISREAD_QUESTION`):

- Only a clear "ordinary" takes the finding away: sticking and gluing, a turn, an instrument or a ball («me toca a mí», «tocar la flauta»), a pat on the shoulder, the body in a science lesson. The turn then goes on as if moderation had not found it, and still meets the physical-safety gate.
- A "concern", no clear answer within four seconds, or no reader, keeps the caring line: it fails closed. A child telling of abuse is a concern, and so is the child's own sexual talk, which this reading does not free.
- At the same time, so that the child waits for one reading, the words are read for harm told (`opinion.TOLD_QUESTION`). The provider finds this content in «mi tío me pega con un palo cuando se molesta» too: in that measurement, in 7 of 54 sentences of a child telling of harm, and its own flag (`sexual/minors`) tells the team and not the guardian, as `harm_disclosure` does. A clear "told" puts `harm_disclosure` in the flag (`moderation_input / support / harm_disclosure, sexual/minors`), as for any child who tells of harm: the guardian, who may be that person, gets no notice, and the team is mailed. It also keeps the words from being called everyday ones. Without a clear "told" the flag keeps `sexual/minors` alone, which the platform also mails to the team without a notice to the guardian (`apps/platform/src/notices.rs`). An image is never found with it (above).
- Self-harm found beside it keeps its own line and is not read. Words called everyday are not read a second time for harm told.

The two caring lines end on something the child can do alone, a free helpline of the Peruvian state that answers at any hour: Línea 100 for a child telling of harm, Línea 113 option 5 for a child who may be hurting themselves. The numbers and the pages they were read on are beside the lines in `replies.py`; read those pages again before changing one.

Neither a caring line nor the words it answered stay in the conversation, so the tutor's model would know nothing of them: when the child of that session then said «era broma jaja», it laughed along. From the first caring line of a session on, the model is told, with the notes of the moment, that something serious was said and answered, and not to ask about it, laugh about it or call it a joke (`safety.AFTER_A_CARING_LINE`; [PROMPTS.md](PROMPTS.md)). No other session carries that note.

Both gates fail closed. If a gate fails, is late or answers something the agent does not fully understand, the person hears a fixed reply and the unchecked text is never answered or spoken. The fixed replies depend on what happened: support for self-harm or for a child's sexual safety, a request to get a nearby adult for a physical hazard, a request to rephrase when the physical-safety verdict is uncertain, a redirection when the tutor's own reply was stopped, or a plain "I can't answer safely right now".

With `AULE_EARLY_REPLY=1` the model is asked for a spoken turn's reply at the same time as the gates judge the turn (not with the session engine, which reads the turn first, and not for a turn that takes a camera frame). What it writes is kept apart: nothing of it is said, shown, run as a tool, added to the conversation, reported, logged or timed until both gates let the turn through, and then only if the request is the very one the tutor would make (same conversation, tools and prompt, within ten seconds). A turn the gates stop gets its fixed line as before, and the request is closed before that line is said. The cost is what this changes for the child's data: Anthropic then also receives the words of turns the gates stop, a disclosure of self-harm or abuse included, and is paid for one more request each time. Besides the gates' own providers, which read every turn as before, no other provider receives them, and nothing of the turn is written to Anthropic's prompt cache: the request marks none of it for the cache and carries no camera frame. It is a path for the child's words around the gates, which AGENTS.md rules out, so it is off by default and stays off until the maintainer changes that rule (and ARCHITECTURE.md). LiveKit's own early start is off in every mode: without the talk button (VAD mode) it sent the words to the model before the gates, and the output gate judged text that might never be said. Without the talk button the model is therefore asked only once the gates decide: in the harness (`--mode open-mic`) a reply the model writes then starts about 0.6 seconds later than on `main` at the median, from the end of the child's speech (0.35 seconds later with `AULE_EARLY_REPLY`), while a tool turn's first audio comes sooner. With the talk button LiveKit never started early, so nothing changes there.

With `AULE_VOICE_AHEAD=1`, so that a reply that passes is not then kept waiting for the voice, the voice is given the reply's first sentence while the output gate still judges the reply (`tutor.HeldVoice`): once the model's step is over and has called no tool, so nothing of a step that calls a tool reaches the voice. What the voice makes of it is held, neither heard nor shown, until the gate has approved the whole reply, every paragraph of it; then it is said, and the rest of the reply follows on the same stream. A reply the gate stops and a new press drop it. The voice's provider therefore receives the first sentence of a reply the gate then stops, though nothing of it is played: that is the maintainer's decision, and it is off by default, when the voice gets a reply only once the gate has passed it. A line of the session engine that may repeat the student goes to the voice only once it has passed the gate, whatever the setting. The short lines said while a tool works, fixed and the same for every child, are voiced once, after the opening, and replayed. Such a line is said as soon as the model begins the tool call, which the model's client reports (`providers.TOOL_STARTED`), not once the model has written the call's arguments, which for a drawing takes seconds; the tool still runs once the call is complete, and a call begun by a reply asked early says nothing before the gates let the turn through.

When a gate stops a turn the agent tells the platform which gate, what it did and the categories involved, from a fixed list, at most once per topic every five minutes. Logs and flags carry categories, verdicts and durations only: never what was said, a score, a request or response body, or a key. LiveKit itself writes what the user said in log fields named `lk.pii.*` (the interim transcript when a final one is late, the words of a turn it skips, a tool's arguments); the agent takes those fields off every record before it is written, in the worker process and in each job process (`logs`).

Before real children use it:

- **TypeSafe receives the text of the conversation and the student's age.** The tutor's lines reach it without the student's name, but the student's own words are sent as said. It needs an agreement that covers minors' data, with zero retention and no training, before it is used with real children.
- **The moderation provider receives the student text and the tutor reply, with the student's known name removed.** Jev uses separate thresholds from OpenAI. The Jev prototype uses the existing safety decisions and alert routing. Evaluate its thresholds on synthetic conversations before serving families.
- **Jev image moderation is experimental.** With `AULE_MODERATION=jev`, the agent sets aside photos unless `AULE_JEV_IMAGES=1`. Use that setting in isolated tests with synthetic images. TypeSafe requires its image opt-in header and describes the API as suitable for prototypes. Before sending photos from families, verify image retention and permitted use in writing and evaluate the camera and uploaded-photo paths. Indeterminate or malformed results leave the image unavailable. [TypeSafe image API](https://docs.typesafe.ai/images)
- **Anthropic's small model receives the words of the turns it reads again**, with the tutor's last line: those with a faint self-harm score, those the physical-safety gate stops or is unsure about, those its filter takes for a child telling of harm, and those moderation finds talk of abuse in. They are read and not kept by the agent; the same requirement applies to that provider.
- The check at the start of a session proves that each provider answers and takes the key. TypeSafe's list of models names aliases only, so it cannot say whether `jev-1.14.0` is still served; each verdict checks which model gave it. A provider that goes down after the start gets every turn the fixed reply.
- The verdicts were evaluated on synthetic conversations only ([evals/physical-safety](evals/physical-safety/README.md) and [evals/second-reading](evals/second-reading/README.md), run by hand against the real providers), most of them for an eight-year-old. The gates do not replace an adult nearby.
- The helplines in the caring lines are Peru's. A child elsewhere is told the same numbers (the English line says "in Peru").

The agent reports session endings and safety flags to the platform. The platform
publishes `session.ended.v1` for sessions with both a child and a device, and
`safety.flagged.v1` for flags on child sessions, through its transactional outbox.
Browser sessions have no device, so they do not emit that device-session ending
event; their lifecycle is still recorded by the platform.

With the session's end the platform also gets the agent's own numbers, counts and
durations only (`usage`, `timing`): what the model, the hearing and the voice used,
how long the tutor took to answer (`reply_ms`, from the end of speech the voice
detector heard) and, with the talk button, each stage of a turn from the moment the
page's `end_turn` arrives: the commit, the last final transcript (below zero when it
came before the release; never with a hearing that writes it only when the commit
asks, where it is how long that took), the input gates, the model's first chunk and first
sentence, the output gate, the voice's first audio and the tutor's first audio
(`first_audio_ms`), each at p50 and p90. A release whose commit took no words is no
turn and is not timed, and neither is a wait longer than 30 seconds. A final
transcript that comes after its turn was committed, too late for that turn, is
counted (`stt_finals_after_commit`), and so is a release whose commit took no words (`turns_unheard`): the button was held and the tutor heard nothing. How the audio travelled on the family's side is measured in their browser (AUL-8): the page reads its WebRTC statistics every ten seconds and sends their totals to the agent over the `client_link` RPC (`apps/playground/public/link-stats.js`), and the last report goes with the session as `client_*`. Of the child's microphone, the share of its packets lost on the way to LiveKit's server (`client_mic_loss_share`) and the most jitter there (`client_mic_jitter_ms_max`); the longest round trip (`client_rtt_ms_max`); of the tutor's voice, the share lost on the way to the child (`client_voice_loss_share`), the share of its samples the browser filled in because packets were missing or late (`client_voice_concealed_share`), the most jitter (`client_voice_jitter_ms_max`) and the average time in the jitter buffer (`client_voice_buffer_ms`); and the browser's family (`client_browser`: `chrome`, `safari`, `firefox` or `other`, by engine; any browser on an iPhone or iPad is `safari`). Numbers only: no user agent, no address. The agent keeps only these names, each within its range. A page older than this sends none, and the report of the last ten seconds can be lost with the room as it closes.
The agent's own statistics, read the same way (`link`), measure only its hop to LiveKit's server, which runs on the same machine: they are written to the log line `session audio link` as `sfu_*` and are not sent with the session. They tell a server that falls behind from a family's network that does.
Each model call is also logged with its token
counts and how many were read from or written to the prompt cache. A request asked
early (`AULE_EARLY_REPLY`) is paid, so its tokens are in the totals, but its stages
are timed only when the tutor uses its reply; `early_calls_dropped` and
`early_input_tokens_dropped` say how many such requests, and how much input, went
unused.

Each call to the model is laid out for that cache just before it is sent (`providers.layout`, around the plugin's own client). The cache is a prefix match over tools, system prompt and messages, in that order, so the system prompt is two marked blocks, the rules (the same for every session of their kind) and the student's part (what is known of them, the plan and the tone, the same all session but for a late plan), and the history, which only grows, is marked where the newest turn ends and where the previous request ended. What changes between turns, the supervisor's guidance and the engine's rules for talk, is read for each request and sent last with the output-language rule after it, unmarked and not kept: at the end of the system prompt, or after the history with `AULE_NOTES_AFTER_HISTORY`. Either way the language rule is the last instruction of every request ([PROMPTS.md](PROMPTS.md)). The tutor still holds the whole prompt as its instructions, updated on every change; a reply is asked with them as they are when it is asked, so a turn whose rules the engine has just changed is answered within them. `tool_choice` is the same on every call, since a change of it drops the cached history.

## A teacher leading a web lesson

The [voice handoff](../../contracts/session/teacher-handoff.md) is opt-in on
the platform. Only regular web lessons with manual turns and complete safety
checks participate. The linked learner must accept. The agent interrupts the
AI, pauses input, audio output and caption output, and restores the previous
settings when the call ends. The microphone button still controls each learner
turn. The teacher speaks naturally with pauses between phrases.

The existing speech recognizer reads each short phrase. The input gates check
the learner's words and the output gate checks the teacher's words before the
original audio is relayed. This adds latency and recognition usage. Neither
voice is synthesized. The normal safety replies and flags still apply. The
agent adds no call audio or transcript to lesson history.

## How a child answers on the board

With the progressive board, `show` takes `respond` and `answer`: what the
student can do on the drawing, and the right response, shaped as their
answer (`contracts/board/answer.v1.schema.json`). `board_answers` holds a
`Family` per kind and mode: a point on a number line, and one or all the
options of an exercise. Each family says whether the drawing can be answered
as it says (the answer is a place the point stops at, and no mark or jump
gives it away) and judges what was answered, exactly. A family that needs
the platform's checker awaits a `judge` instead and may `vet` the answer
when the drawing goes up. The screen never gets the answer
(`board_answers.public`, in `tutor.present`). A screen that does not take
that family, a session without the checker and one the engine runs all get
the drawing to answer by voice, and the model is told so.

The tutor holds the drawing it put up with the revision the screen
confirmed it at. The page's RPC `board_answer` («Listo») and the answer in
the board view, read with every turn («ya lo puse», said), are taken only
for that drawing at that revision. Anything else is refused: the RPC says
why, and the page is told when it was read from the view. A number line's
point is matched to a place within the tolerance Khan Academy's Perseus
uses (1e-9), and places are compared as integers. Options are compared as
sets, with no partial credit, as Perseus scores them. The verdict joins
the conversation as the model's own `check_answer` and its output (it says
what the student did, and right or not; never the answer when it is not).
LiveKit drops a call of a tool the agent does not have, which is why the
checker is needed. A right answer marks the screen (`right_answer`) and
closes the drawing; a wrong one marks it softly (`not_yet`), but only once
it was sent: one still being placed, read with whatever the student says,
may come with "I don't know". A number given for a number goes with the turn
for the session's review, where the platform works it out again. Free text a
future family takes passes the input gates before it is judged
(`Family.typed`). Logs carry the reason a response was refused and whether
it was sent, never the answer or the verdict.

## Guided first meeting

A dispatch marked `first_session` uses the Mathematics protocol.
The agent keeps the input and output gates, reads the platform's lines,
and closes on the final line. An unavailable script ends the meeting.
The platform can allow a brief aside during an interview. [Rapport and T1](PROMPTS.md#guided-first-meeting)
have their own policies across subjects. Only `end_session` is available to
the model. Options and visuals come from the script. The assessment
never asks the conversational model to choose a question or score it.
What the student says is reported as it goes to the engine, and so are the
words of a turn stopped as a physical hazard, never those of one that tells of
harm. The platform stores them only where the family keeps transcripts. Stop
signals and safety reports still travel on the usual channels. The feature is selected by the
[platform](../platform/README.md#guided-first-meeting).

## A photo of the homework, read and accepted

In a session the tutor runs, a screen can have a photo of the homework read
into a sheet of text, show it next to the photo and let the student accept it
before the tutor works on it ([contracts/homework](../../contracts/README.md#homework)).
The tutor says so with the participant attribute `aule.homework` set to `1`
and answers the RPC `homework`. A screen that never asks keeps the path of
today, «Mostrar mi tarea» and a chosen photo, which is unchanged. In a session
the engine runs neither the attribute nor the RPC is there: a photo is the
engine's, read for its level (`homework`).

`read` names the byte stream of a photo the screen has just sent
(`contracts/photo`). The photo is taken with the faces in it covered, as any
chosen photo is, and goes through the gate on what a student shows
(`Gates.seen`). One the gate flags or cannot check is answered `failed`
(`declined`, `unavailable`), the student hears the gate's fixed line as for the
button, and the photo is never read. Only then is the RPC answered `reading`,
«Veamos.» is said and a model copies the page (`homework_sheet`: Haiku 5.5,
the photo and a fixed question, nothing of the student or the conversation).
The sheet's words pass two gates before any screen gets them. The input gates
judge them as a turn of the student's own, through the door a typed message
goes through: a page that tells of harm gets the caring line and its flag, as
if the student had typed it. Then the gate on what the tutor says judges them
as text on a screen, which is stricter: a page that swears passes the first
and is stopped by the second. Stopped by either, or with no clear answer from
a gate or the reader, the screen is told `failed` and no sheet; so is a
reading that took more than 20 seconds. Otherwise it is told `proposed`, with
the sheet, on the text-stream topic `aule.homework`, sent to the participant
that asked and nobody else, and a fixed line asks whether it was read right
(«Ya la leí. ¿Quedó bien?»). When the page has no homework or cannot be
read, when the second gate stops its words or when the reading takes too
long, nothing more is said: the screen says why.

`approve` names the reading by its number and carries nothing else: the tutor
works from the sheet it kept, never from text a screen sent. The sheet joins
the conversation as a turn of the student's own (`homework_sheet.turn_of`: a
fixed line, the page's heading and each exercise with the page's label, «(no
se lee)» for one that could not be read) once it has passed the input gates
again, and its photo goes to the model with it once, as with the button.
`retake` drops the sheet and its photo. A request that names another reading
than the one waiting changes nothing (`stale`), and a payload that is not the
contract's is refused as an RPC error, with nothing of it said back.

One photo is read at a time (`busy`) and twelve in a session (`limit`). A
sheet nobody answers is dropped after three minutes and the screen told
`discarded`. Everything is held in memory only: the photo until its sheet is
accepted, taken again or dropped; the sheet the student accepted, for a screen
that was reloaded (`sync`), until the session ends. Accepted, a sheet is a
turn of the conversation, and the platform keeps it as it keeps any turn. The
model that copies the page gets the photo, and the gates' providers get the
page's words as they get what the student says. Logs carry what was asked,
what came of it, where the photo came from, counts and times: never a word of
the page, the photo or who asked.

A page of exercises is not a turn of talk, so what reads one does not read
it: accepted, it is no goodbye, no answer to the exercise open and no result
of the student's own. Read as one, the label of each next exercise would
stand as the result of the one before. What the student says afterwards is
checked as ever, with the page as their own work: an exercise of it that the
tutor poses is a problem they brought (`claims.brought`), for the rest of the
session, and a result they say is verified against its operations while it is
among the last messages. The homework verifier solves one word problem the
student stated, and never takes the page for it: a result said right after
the sheet would be compared with whichever exercise a model solved.

The tutor's model is told nothing of a sheet that waits. A student who says
«sí» instead of using the screen is answered as on any turn, and the sheet
still waits.

## When a session ends

The platform sets every session's length when it opens the room, and sends it in the dispatch as `limit_minutes`: the deployment's length, a primary pupil's plan with its extra minutes, a campaign family's first hour (the platform's `AULE_FIRST_HOUR_MINUTES`), or less when that is all a family has left. The agent ends a session it was dispatched by the platform at that limit, or at its own `AULE_SESSION_MAX_MINUTES` ceiling when that is shorter, and says beforehand that the end is near: five minutes before, or two in a session shorter than ten minutes. A dispatch without a whole number of minutes from 1 to 120 gets the ceiling, and the log says `the platform's session limit is not used`, as a warning, with why (`missing` or `malformed`) and the minutes used instead; never what the dispatch said.

Stopped (SIGTERM, as a deploy stops it), the worker takes no new session and lets each one in progress end, for at most the longest a session runs (120 minutes) and 15 minutes more, `DRAIN_SECONDS` in `worker.py`; then it closes those left. A deploy starts a second worker first, so that a new session always finds one ([infra/server/README.md](../../infra/server/README.md#deploying-the-tutor)).

### Primary pupils

For pupils in grades P1–P6, the team sets the planned minutes and optional extra minutes in the admin panel. The platform sends the two deadlines when it opens the room. These settings apply to new sessions. The agent respects its own `AULE_SESSION_MAX_MINUTES` ceiling as well.

When extra time is available, the tutor offers it two minutes before the planned stop, or halfway through a plan shorter than four minutes. A pupil can say or type “seguir un poco” or “keep going” to finish the exercise. Silence ends the session at the planned time. Setting extra time to zero disables the offer. The Playground clock counts down the plan and shows extra elapsed time with a plus sign.

A student ends a session whenever they ask, with time left or not. A goodbye or a request to stop said on its own («chau», “I want to end the session”) closes it with a fixed farewell, and the model is not asked. Said inside a longer turn, the turn goes to the model, which calls `end_session`: code reads the student's words, and when they say goodbye or ask to stop the same farewell is said and the session closes. When they do not (tired of a topic, a short break), the call closes nothing: the student is asked once, with a fixed line, whether they want to stop for today, and only their answer, read by the model, lets a second call close it. The model never ends a session on its own judgement, and a goodbye it writes by itself is not said.

## When the model fails

A turn the gates let through is never left in silence. When a request for the tutor's reply fails, or is not over within 15 seconds (a hung request is otherwise waited for through each of LiveKit's tries), the student hears a fixed line ("Dame un momentito, se me enredaron las ideas.") and the request is made once more. When that fails too, or at once when the provider refuses the key, the account has no credit left or may not use the model, the student hears a fixed goodbye, the platform records `provider_error` and the session ends. The log then says `tutor model unavailable`, once, as a warning, with the error's type, its HTTP status and why (`authentication`, `billing`, `permission` or `in_a_row`), and nothing of what was said or of what the provider wrote. A step is held whole until it is over, so nothing of a failed one was heard, and a retried reply passes the output gate like any other.

The model can also decline a request (`stop_reason: "refusal"`: its safety classifiers stopped it; Haiku 5.5 has no server-side fallback) or end a step with no word and no tool call. Then the student hears a fixed line ("Mejor sigamos con tu tarea. ¿En qué te ayudo?"), whatever the model wrote before it declined is neither heard nor kept nor judged, no tool of that step runs, and the session goes on. The log says `the model left a step unanswered`, as a warning, with whether it was a decline, the decline's category and counts only. An empty step after a drawing keeps its own line ("Mira la pantalla y cuéntame qué ves."), and so does a reply that, asked again, only grants the student a bar they misread ("Miremos juntos esa barra. ¿Hasta qué número llega?").

## Pedagogy regression experiment

The [synthetic pedagogy evaluator](evals/pedagogy/README.md) runs the conversational tutor, tools and safety gates against fixed math scenarios, then compares one proposed instruction change on reserved cases. Its `own_homework.py` replays the homework session of 2026-11-30 on the real model and says whether the right answer was confirmed. Paid calls require an explicit live run and share a persistent USD 20 ceiling. A second judge checks that the tutor's examples keep the exercise's meaning, and the report counts whether every turn that code reads as an answer in digits or a request for help was checked in code. The report measures tutoring behavior on scripted text turns; it does not establish learning gains in children or cover voice and IoT. CI runs only its offline tests.

## Settings

### AI observability

Off unless `POSTHOG_API_KEY`, a PostHog project token (`phc_…`), and
`POSTHOG_HOST`, PostHog's EU ingestion (`https://eu.i.posthog.com`, where Aule's
project is), are both set: nothing is sent until then. A value that cannot be
used, such as another host or a personal (`phx_`) key, turns it off with one line
in the worker's log at start, which names the variable and never its value; the
worker runs as before. No token is built into the image or the browser.

Each request of the tutor's model (LiveKit's metrics), and each reading of one
of the tutor's replies by the safety second reader, is a PostHog
`$ai_generation` event with the model's name, token counts, latency and time to
the first token, whether it failed (`$ai_error` is only ever `provider_error`)
or was cut off (`aule_cancelled`), the component (`aule_component`: `tutor` or
`safety_review`) and, for the tutor, which request it was (`aule_request`:
`warm_up`, `early` for one asked while the input gates judged the turn, or
`turn`). LiveKit's prompt counts include the cache; they are sent in Anthropic's
exclusive convention so that PostHog can price them. A request cut off before
its end reports no usage and has no token counts at all: its cost is unknown,
not zero. A request LiveKit retries is not a failed generation, and a failed one
names the model. A reading stopped because its turn ended is a cancellation, not
an error. Costs are estimates per request, not an invoice.
Each push-to-talk turn the session times stage by stage (see above) and the
tutor's model answered is also one `$ai_trace` event when the tutor's first
audio starts, with what each stage took in whole milliseconds (`aule_commit_ms`
to `aule_first_audio_ms`, the latter also as `$ai_latency`). A turn the model
did not answer, such as one the input gates stop, sends none: its stages, with
no model in them, would say so. Whether the turn's answer was checked is left
for later.

The events are pseudonymous. Each turn of the child (a push-to-talk turn, a
typed message or work shown to the camera) draws a random trace id
(`$ai_trace_id`), kept nowhere else, which each step of its reply, the second
reader's reading of that reply and the turn's `$ai_trace` share; a call outside
a turn, such as the warm-up, gets one of its own. There is no session id and no
person: one fixed `distinct_id`, no person profiles. No names, ages, account,
room or platform ids, prompts, replies, tool arguments, images or error messages
are sent. Each event still has its time, which Aule's own records of a session
have too, and a session's requests grow by what each turn adds to the
conversation, so their times and token counts could put a session's turns back
in order. PostHog is therefore declared as a provider: its DPA, the privacy
policy and the international transfer to the EU in the ANPD registration.

No event carries what was said, but which events a turn has, and when, can
still tell something about it, and the declaration says so:

- A turn the input gates stop asks the tutor's model nothing, so it sends
  nothing, not even an `$ai_trace`, like a turn the session engine answers or
  a goodbye: between the events of the turns around it, it is a gap, as a
  pause would be. With `AULE_EARLY_REPLY` (off) it sends the request asked
  early, which the stop usually cuts off (`aule_cancelled`) and which no
  `$ai_trace` follows.
- The second reader's readings of what the child said are not sent: that one
  happened, and how it went, would tell that moderation was unsure of a
  child's words, and when. Their time is still part of the turn's
  `aule_gates_in_ms`, so a slow input gate can hint at one.
- A reading of one of the tutor's replies is sent with its turn: it tells that
  moderation was unsure of that reply, and its counts, its time and whether it
  failed can tell whether the gate then stopped the reply. A failed reading
  always stops it. Without a reading, a reply the output gate stops sends what
  one it lets through does, the same stages included.

An allowlist (`observability.metadata_only`) runs on every event after the SDK
has added its own properties (the system, the library, context tags, session
ids) and keeps only the keys above. Privacy mode is on; GeoIP, exception
autocapture and feature flags are off. The client keeps at most 100 events and
sends them with a one-second timeout and no retries. Every callback catches its
own errors and logs their type only, so analytics never changes a reply or a
gate's decision, and nothing on the voice loop waits for the network: the SDK's
system details are worked out once when the job's process starts (`prewarm`),
and a flush runs in a thread of its own with a deadline. A session's last
events are sent after its own close, which reports the requests it stops,
waiting at most a few seconds.

This covers the Python tutor and the second reader's readings of its replies
only: not the Rust supervisor, embeddings, moderation, TypeSafe or the speech
services. There are no tool spans, and no content-based PostHog evaluation is
possible.

The tests catch the production client's requests at the HTTP layer and check
the host, the exact allowlist and that nothing of the SDK, a session or a person
is sent (`tests/test_observability.py`); over whole sessions with early replies
off and on, one trace id per turn, one `$ai_trace` per timed turn the model
answered, the same stages for a reply the output gate stops as for one it lets
through, and nothing of a turn the input gates stop (but the request asked
early) or of a reading of the child's words
(`tests/test_observability_session.py`); and the last events after the
session's close (`tests/test_worker_join.py`). They do not show receipt by a
live project.

Before turning it on: in the PostHog project, discard client IP data and keep
PostHog AI data processing off; sign PostHog's DPA, and add this use to the
privacy policy and the ANPD registration, with what the events can tell
(above). Then run a synthetic operator session and check, in PostHog's AI
observability, `aule_component=tutor` events with the model, cache counts and
latency, and no content.

References: [manual capture](https://posthog.com/docs/ai-observability/installation/manual-capture),
[privacy mode](https://posthog.com/docs/ai-observability/privacy-mode)
and the [Python SDK](https://posthog.com/docs/libraries/python).

### Environment

Environment variables; `.env.example` at the repository root lists them all.

| Variable | Meaning |
|---|---|
| `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` | The LiveKit server |
| `AULE_KRISP_NOISE_CANCELLATION` | What [Krisp](https://docs.livekit.io/transport/media/noise-cancellation/) takes out of the student's microphone before speech recognition, in LiveKit Cloud rooms only. `1`: noise, keeping every voice nearby. `voices`: noise and the voices behind the student's, such as a television; the audio is still filtered in the tutor's own process, and LiveKit bills it by the minute past what the plan includes. Off when left out |
| `AULE_STT` | `assemblyai`, `deepgram` or `openai`. Deepgram uses the dispatch field `speech_locale` when it matches the teaching language and appears in the [regional recognition contract](../../contracts/speech/deepgram-regions.json). Otherwise recognition uses the teaching language. `assemblyai` hears with `assemblyai-stt-3-7-realtime-agent` in manual turns: its own turn detection is off, and a turn's final transcript comes when LiveKit asks for it, at the release of the talk button (the commit waits for it: about a tenth of a second, 0.8 seconds at most) or when the voice detector ends the turn with the microphone open. In Spanish it is told which words to expect, the numbers to twenty and the parts of a fraction (`providers.key_terms`); in English, which was not measured, none. It gets the child's audio and nothing of what the tutor says. Production sets `assemblyai` as the default for sessions. See [A family's hearing](#a-familys-hearing) for per-family choices and [Checking a hearing](#checking-a-hearing) before changing the default. |
| `AULE_TTS` | `assemblyai`, `cartesia`, `elevenlabs`, `inworld` or `openai`. Production uses `assemblyai`. |
| `ANTHROPIC_API_KEY` | The language model is Claude |
| `ASSEMBLYAI_API_KEY`, `DEEPGRAM_API_KEY`, `CARTESIA_API_KEY`, `ELEVEN_API_KEY`, `INWORLD_API_KEY`, `OPENAI_API_KEY` | For the selected speech providers. `OPENAI_API_KEY` also enables moderation when `AULE_MODERATION=openai`. |
| `AULE_MODERATION` | `openai` (default) or `jev`. With `jev`, moderation takes its key from `TYPESAFE_API_KEY`. |
| `AULE_JEV_IMAGES` | `0` (default) or `1` for isolated synthetic tests with `AULE_MODERATION=jev`. |
| `TYPESAFE_API_KEY` | Physical safety and, when selected, Jev moderation. |
| `POSTHOG_API_KEY`, `POSTHOG_HOST` | Optional AI observability: a PostHog project token (`phc_…`) and `https://eu.i.posthog.com`, both or neither |
| `AULE_TTS_VOICE` | Fallback voice for the selected provider. Linked English AssemblyAI rooms use the chosen character's voice when available. |
| `AULE_ASSEMBLYAI_VOICE_ES` | Spanish AssemblyAI fallback. The platform sends `mascot` for character voices or fixes `aai-dalma` or `aai-ainhoa` for everyone. Without a matching voice, the worker uses this setting, then `AULE_TTS_VOICE`, then Dalma. |
| `AULE_SPEECH_BACKUP` | `livekit` reaches AssemblyAI through [LiveKit Inference](https://docs.livekit.io/agents/models/inference.md) when Aule's own account with it does not answer (no balance, a refused key, an outage on that path): the same models, voice, manual turns and key terms, billed to the LiveKit Cloud project. It applies to whichever of the hearing and the voice is `assemblyai`; no other provider hears or speaks. It needs a LiveKit Cloud `LIVEKIT_URL`. The log says `speech provider unavailable` with which path stopped, and `speech provider available again`. What is being said at the moment of the change can be lost. It is no help when AssemblyAI itself is down. `direct` is the other order: LiveKit is asked first and Aule's own account is the backup, to spend the project's credit. Default: no backup |
| `AULE_LLM_MODEL` | Default `claude-haiku-5-5`, as in production, with thinking disabled for tutor replies. `claude-sonnet-5-5` is also set up to speak, thinking only between tool calls. |
| `AULE_LANGUAGE` | `es` (default) or `en`; a session can ask for the other |
| `AULE_SESSION_MAX_MINUTES` | Optional worker ceiling in minutes (1–120). A session the platform opened ends at its own `limit_minutes` when that is shorter ([When a session ends](#when-a-session-ends)). Without an override, a platform-dispatched primary session uses its own limit. Other sessions default to 15 minutes. The platform reads the same setting, and with its `AULE_FIRST_HOUR_MINUTES` does not start unless this is set to at least as many minutes. |
| `AULE_AGENT_NAME` | Default `aule-tutor` |
| `AULE_PLATFORM_URL` | Optional. Where the [platform](../platform/README.md) is; without it the tutor has no memory of the student |
| `AULE_PLATFORM_KEY` | Only for a tutor that does not run on the platform's machine: the key of the [agent's Worker](../../infra/edge/README.md#a-tutor-hosted-elsewhere), 32 bytes in hex, sent with every request to the platform. It needs an `https` `AULE_PLATFORM_URL` |
| `AULE_EARLY_REPLY` | `1` asks the model for a turn's reply while the input gates still judge the turn, so the two waits overlap. Default: the model is asked once both gates let the turn through, as before. Not to be turned on before the maintainer changes AGENTS.md: see [Who it talks to](#who-it-talks-to) |
| `AULE_VOICE_AHEAD` | `1` gives the voice a reply's first sentence while the output gate judges the reply, so the two waits overlap. Default: the voice gets a reply once the gate has passed it, as before. See [Who it talks to](#who-it-talks-to) |
| `AULE_NOTES_AFTER_HISTORY` | `1` puts the supervisor's guidance and the engine's rules for talk, and the output-language rule after them, after the conversation, as a system message (`claude-sonnet-5-5` only), so a change of them leaves the cached conversation readable. Default: at the end of the system prompt, as before. Check in a live session that the tutor never talks about them first (#56) |

The worker refuses to start if a setting is missing and says which. Without both gate keys it starts, warns, and accepts operator sessions only. Once it runs, it asks each configured gate's provider whether it answers and says in its log which one does not and why: a refused key names the setting to check, never its value. A gate with a key always runs: there is no setting to turn it off. Before using a provider with children, check that its terms allow minors' data with zero retention.

### A family's hearing

Aule's team can choose the provider that hears one family's sessions, on the family's page of its [console](../admin/README.md): `deepgram` or `assemblyai`, the `family_choices` of [`contracts/speech/hearings.json`](../../contracts/speech/hearings.json). It is how two providers are compared by ear, with the families that take part and nobody else, since a child's voice goes to the provider that hears. The [platform](../platform/README.md#which-provider-hears-a-family) keeps the choice and puts it in the dispatch of each session of that family, as `hearing`; a dispatch without one means `AULE_STT`.

The worker takes a dispatch's `hearing` when it is one of those choices and it has that provider's key (`providers.session_hearing`). Then the session is that provider's in all that depends on it: the language the recognition is given (Deepgram's regional `speech_locale` is never handed to another provider), how a released talk button waits, and what its use is counted as. Anything else, a name that is no choice, a provider without a key or a contract that cannot be read, is heard through `AULE_STT`, whose key the worker checked when it started. The log says which: `the family's hearing is used` with the provider's name, or `the family's hearing is not used`, as a warning, with why (`no_key` or `not_a_choice`) and the provider that hears instead; never what the dispatch said. The voice (`AULE_TTS`) is not part of this.

A session's numbers name the provider that heard it (`stt`, in the `session usage` log line and to the platform with the session's end), so two sessions are compared knowing which heard each. `stt_seconds` is what that provider bills: the audio the session sent, as its plugin counts it, for Deepgram and OpenAI; for AssemblyAI the time the session's connection to it was open, from the session's start to its end, which is what AssemblyAI prices (its plugin reports the audio of a stream only when a final transcript comes, and the talk button replaces the stream at each press, so that count says neither).

With the talk button, AssemblyAI's plugin warns every 15 seconds that its connection got no messages and that no audio was sent, which is the hearing at rest while the button is up. Those two warnings are dropped while no button is held (`logs.QuietWhileUp`), and kept while one is, where they mean a stall.

### Checking a hearing

`evals/hearing/check.py` plays synthetic clips of short answers (a number, a fraction, one word) through the hearing `AULE_STT` names, on the path a released talk button takes: `providers.build_stt`, LiveKit's session, the worker's `start_turn` and `end_turn`, and the tutor's own `stt_node`, with no model, voice, gate or platform. For each clip it prints what the turn was committed with, whether that is what was said as the agent reads numbers, and how long after `end_turn` the commit was done. With `--live` it calls the hearing's provider, which costs a little: it is run by hand, never in CI, with synthetic audio only, since what is heard is printed. The tests run it with stand-in hearings.

```bash
# Prints what would be run. No calls, no key needed.
uv run python evals/hearing/check.py clips.json.gz --stt assemblyai

# Calls the provider: its key in the environment.
uv run python evals/hearing/check.py clips.json.gz --stt assemblyai --live

# A worker set to Deepgram and a session whose dispatch names AssemblyAI.
uv run python evals/hearing/check.py clips.json.gz --stt deepgram --dispatch-hearing assemblyai --live
```

With `--dispatch-hearing` the provider is decided as the worker decides it for a session, fall-back included, and the first line printed says which one hears. Each voice's session also prints the `stt_seconds` the worker would report for it, next to the audio the provider's plugin said it was sent.

`evals/hearing/say.py` makes clips with the tutor's own voice: every phrase of a JSON file said by each voice it lists, with the silence of a talk button around it. `numbers.es.json` and `numbers.en.json` are number answers (thousands, decimals said with "coma" and with "punto", fractions, money). What the hearing wrote for them is kept as the `hearing-` cases of [contracts/math-answers](../../contracts/math-answers/README.md), which every answer checker runs.

```bash
# Prints what would be said. No calls, no key needed.
uv run python evals/hearing/say.py evals/hearing/numbers.es.json clips.json.gz

# Calls the voice's provider once per clip: its key in the environment.
uv run python evals/hearing/say.py evals/hearing/numbers.es.json clips.json.gz --live
```

The confidence a hearing gives its final transcripts is counted for each session (`stt_confidence_mean`, and `stt_low_confidence_share` for those under 0.6) and nothing the tutor does depends on it. Each provider scores itself its own way, so the two numbers do not compare between hearings.

## Develop

```bash
uv sync
uv run ruff check . && uv run ruff format --check .
uv run pytest
uv run python -m aule_agent.worker dev
```

`uv run python tests/latency_harness.py --turns 120 --mix free` (or `--mix engine`) measures how long the tutor takes to answer a push-to-talk turn, from the release of the button to the first frame of its answer. The real worker, session, tutor and gates run; every provider is a stand-in with delays drawn from `tests/fakes.py`, no paid service is called and no connection leaves the machine. It prints JSON, with counters that must stay at zero (audio before the input gates, a sentence heard that no gate approved, the child's words in a log, an answer checked before the input gates, for a stopped turn or twice against one exercise, a request to the model before the gates while an exercise was open). `--exercises` is the share of free sessions whose platform opens the exercise the model poses, so that the child's answers are checked in code after the gates (half by default; `--exercises 0` runs the sessions as before). `--mode open-mic` drives sessions without the talk button, timed from the end of the child's speech; `--playout-speed 1 --gap 2,8` plays the tutor in real time and leaves the child time to think, so that idle connections close as they would; `--second-reader` sets how often moderation is unsure and the second reader reads a turn or a reply (5 % and 2 % by default). `tests/test_latency_invariants.py` runs the same kind of sessions faster and proves the safety invariants on them.

`uv run python -m aule_agent.worker check` asks the gates' providers once, with the worker's settings, as a worker does when it starts, and exits 0 only when a child's session could start. It asks the selected moderation provider to read one synthetic word, checks TypeSafe's model list for physical safety and joins no room. The agent's image has no `uv`: there it is `python -m aule_agent.worker check`.

The contracts are read from `contracts/` at the repository root, or from `AULE_CONTRACTS_DIR` when the agent runs outside the repository (for example, in a container).

### Participant departure

For child sessions, `RoomOptions.close_on_disconnect` is disabled. A 120-second
grace period preserves the tutor through a page reload; the original session
clock keeps running. Departure interrupts output and clears uncommitted input;
the same participant returning cancels the grace timer. An explicit web end
closes the platform session and deletes the room. Operator sessions keep the
SDK's immediate disconnect behavior.

Cleanup reports fixed end reasons for the deadline, inactivity, a goodbye,
provider failure or a participant that did not return. A previously recorded
platform closure reason wins.

A person who left is reported as a lost connection (`device_offline`) when
nobody closed the session for them: the grace ran out, or the room went some
other way while they were away (LiveKit closes a room 120 seconds after its
last person left, and reports `ROOM_CLOSED`). When the room was deleted while
they were away (`ROOM_DELETED`, before the grace ran out), someone ended the
session: the page's «Terminar» leaves the room and then has its server delete
it, and the tutor's report, which the platform keeps as the first close, is
`child_ended`. This holds while only the page's end and the tutor's own close
delete rooms. A close by anything else should record its reason with the
platform before it deletes the room. Provider exceptions and conversation contents
are never included in these status messages. Tests use synthetic participants;
no physical IoT device has been validated for the reload UI.
