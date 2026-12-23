// Every spoken line in the game. The audio was made from this.
// who: 'rook' (brother, player one, cyan) or 'kite' (sister, player two, orange).
// set: opening | section | coil | react. dir: the direction given to the speech model.
// A line with no file shows as a caption for a reading time (voice.js) until a file for its id is
// added to assets/voice and its length to index.json, and then it plays, with no other change.
export const LINES = [
  // ---- (a) the opening, over the paper ----
  { id: 'op1', set: 'opening', who: 'kite', text: 'A serpent of bone has circled this mountain for a thousand years.', dir: 'Speak quietly, an old story told too many times, tired and sad.' },
  { id: 'op2', set: 'opening', who: 'rook', text: 'Its turning holds the storm shut. No one alive has seen the sky.', dir: 'A low, flat, weary voice, with quiet grief.' },
  { id: 'op3', set: 'opening', who: 'kite', text: 'Our family kept the lanterns. We carried the dead up, and came back down.', dir: 'Speak gently and quietly, full of sorrow.' },
  { id: 'op4', set: 'opening', who: 'rook', text: 'Now there are two of us. No one left to carry us.', dir: 'Dry and resigned, a tired half smile, deep sadness underneath.' },
  { id: 'op5', say: 'So we go up. We break it. And we let the sky open.', set: 'opening', who: 'kite', text: 'So we go up. We break it. And we let the sky open.', dir: 'Quiet, hard, steady resolve, holding back tears.' },

  // ---- (b) arriving in each section, and at each lantern ----
  { id: 's0e1', set: 'section', who: 'kite', text: 'Last climb for the family, then.', dir: 'Speak quietly with dry, tired humor and a little sadness.' },
  { id: 's0e2', set: 'section', who: 'rook', text: 'Try not to make it a short one.', dir: 'Deadpan, dry, teasing his sister, warm underneath.' },
  { id: 's0l1', set: 'section', who: 'rook', text: 'This street had another name before the rain.', dir: 'Speak softly and slowly, wistful and sad.' },
  { id: 's0l2', set: 'section', who: 'kite', text: 'Mother knew it. She never said.', dir: 'Soft, a little too quick, a small sigh.' },
  { id: 's1e1', set: 'section', who: 'kite', text: 'Every generation built these roofs a little steeper.', dir: 'Slightly out of breath, wry and tired.' },
  { id: 's1e2', set: 'section', who: 'rook', text: 'And every generation complained.', dir: 'Deadpan and dry, a little amused.' },
  { id: 's1l0', set: 'section', who: 'kite', text: 'You are there now. Rest now.', dir: 'By rote, barely voiced, to the wall.' },
  { id: 's1l1', set: 'section', who: 'kite', text: 'We carried our dead up here and put them in the mountain.', dir: 'Speak slowly in a low, solemn, sorrowful voice.' },
  { id: 's1l2', set: 'section', who: 'kite', text: 'Father is in there somewhere.', dir: 'Speak softly, clearly, with a catch of grief.' },
  { id: 's1l3', set: 'section', who: 'rook', text: 'He would say we are late.', dir: 'Gentle, dry, a sad little laugh in the voice.' },
  { id: 's2e1', set: 'section', who: 'kite', text: 'One winter the graves were found empty, all on one night.', dir: 'Speak in a hushed, uneasy voice, like telling a frightening memory.' },
  { id: 's2e2', set: 'section', who: 'rook', text: 'And we kept lighting the lanterns anyway.', dir: 'Quiet, bitter, tired.' },
  { id: 's2l1', set: 'section', who: 'rook', text: 'What came out of the graves went round the mountain, and kept going.', dir: 'Speak low and slowly, grim and quiet.' },
  { id: 's2l2', set: 'section', who: 'kite', text: 'So, technically, it is family.', dir: 'Very dry, deadpan, a dark joke.' },
  { id: 's2l3', set: 'section', who: 'rook', text: 'That explains your temper.', dir: 'Teasing older-brother deadpan, a smile in the voice.' },
  { id: 's3e1', set: 'section', who: 'kite', text: 'It is made of us. That is why bone will bite it and iron won\'t.', dir: 'Speak slowly and solemnly, heavy with sadness.' },
  { id: 's3e2', set: 'section', who: 'rook', text: 'Grandad tried iron.', dir: 'Flat, deadpan, quietly sad.' },
  { id: 's3e3', say: 'I know... I carried him.', set: 'section', who: 'kite', text: 'I know. I carried him.', dir: 'Very quiet, tired, dry, grief held down.' },
  { id: 's3l1', set: 'section', who: 'rook', text: 'So this is the sky. No one who saw it came back down to say.', dir: 'Quiet and awed, moved, at an ordinary pace.' },
  { id: 's3l2', set: 'section', who: 'kite', text: 'You would think someone would have left a note.', dir: 'Dry and wry, trying to hide that she is moved.' },
  { id: 's4e1', set: 'section', who: 'kite', text: 'It turns, and the clouds go round with it. That is all the storm ever was.', dir: 'Slow, quiet anger, no surprise in it.' },
  { id: 's4e2', set: 'section', who: 'rook', text: 'A thousand years of rain, because it won\'t lie down.', dir: 'Low, bitter and angry, nearly a growl.' },
  { id: 's4l1', say: 'It has counted... its bones.', set: 'section', who: 'rook', text: 'It has counted its bones.', dir: 'A low, frightened whisper.' },
  { id: 's4l2', set: 'section', who: 'kite', text: 'Good. Then it knows some are missing.', dir: 'Cold, quiet, dangerous, unafraid.' },

  // ---- first landings on a deck. Voiced, but no trigger says them yet ----
  { id: 's2m1', set: 'landing', who: 'rook', text: 'All these shoes.', dir: 'Quiet, puzzled, a little breathless.' },
  { id: 's2m2', set: 'landing', who: 'kite', text: 'They had a long way to go.', dir: 'Soft, even, not looking at him.' },
  { id: 's2y1', set: 'landing', who: 'kite', text: 'Rook. The boards are dry.', dir: 'Hushed, like a child, almost afraid to say it.' },

  // ---- (d) the Coil ----
  { id: 'cr1', say: 'There it is...', set: 'coil', who: 'kite', text: 'There it is.', dir: 'A shaking, frightened whisper, full of dread.' },
  { id: 'cr2', set: 'coil', who: 'rook', text: 'Bigger than the stories.', dir: 'Breathless and afraid, trying to stay calm.' },
  { id: 'cr3', set: 'coil', who: 'kite', text: 'The stories were written by people who ran.', dir: 'Tense and dry, voice tight with fear, grim humor.' },
  { id: 'cp1', set: 'coil', who: 'kite', text: 'That is the last one. Rook, that is the last one!', dir: 'Shouting over a storm, desperate, urgent and excited, voice cracking.' },
  { id: 'cp2', set: 'coil', who: 'rook', text: 'Then don\'t miss!', dir: 'Shouting, strained, fierce, out of breath.' },
  { id: 'cd1', set: 'coil', who: 'kite', text: 'The rain has stopped.', dir: 'Speak softly with a trembling voice, disbelief, on the edge of tears.' },
  { id: 'cd2', say: 'Down in the street... they are coming outside.', set: 'coil', who: 'rook', text: 'Down in the street, they are coming outside.', dir: 'Soft and slow, his voice breaking, crying quietly with relief.' },
  { id: 'en1', say: 'Nothing is carved up here... No one got this far.', set: 'coil', who: 'rook', text: 'Nothing is carved up here. No one got this far.', dir: 'Very quiet, exhausted, full of wonder and grief.' },
  { id: 'en2', set: 'coil', who: 'kite', text: 'We should carve something.', dir: 'Soft and exhausted, a small tired smile.' },
  { id: 'en3', say: 'In a minute... Look at it first.', set: 'coil', who: 'rook', text: 'In a minute. Look at it first.', dir: 'Gentle, peaceful, very tired, warm.' },
  { id: 'enA', set: 'coil', who: 'kite', text: 'You are there now.', dir: 'A whisper, unhurried. True for the first time.' },
  { id: 'en4', say: 'Mother would have liked... the moon.', set: 'coil', who: 'kite', text: 'Mother would have liked the moon.', dir: 'A soft, tender whisper, crying a little and smiling.' },
  { id: 'en5', set: 'coil', who: 'rook', text: 'What was it called? The street.', dir: 'Quiet, not accusing. He knew she knew.' },
  { id: 'en6', set: 'coil', who: 'kite', text: 'Snow Street.', dir: 'Soft, a little caught out, then at peace.' },
  { id: 'en7', set: 'coil', who: 'rook', text: 'What is snow?', dir: 'Small and curious, like a child.' },

  // ---- (c) reactions ----
  { id: 'hitR1', set: 'react', trigger: 'bigHit', who: 'rook', text: 'Go back to sleep.', dir: 'A hard, grunting effort, quiet and fierce.' },
  { id: 'hitR2', set: 'react', trigger: 'bigHit', who: 'rook', text: 'Up you come.', dir: 'Grim effort.' },
  { id: 'hitK1', set: 'react', trigger: 'bigHit', who: 'kite', text: 'Wait your turn!', dir: 'A fierce shout with effort.' },
  { id: 'hitK2', set: 'react', trigger: 'bigHit', who: 'kite', text: 'Rest now.', dir: 'Out of breath, cold and calm, almost tender.' },
  { id: 'hrtR1', set: 'react', trigger: 'heavyHit', who: 'rook', text: 'Ah! Fine. I\'m fine.', dir: 'A sharp cry of pain, then gritted teeth, not fine at all.' },
  { id: 'hrtR2', set: 'react', trigger: 'heavyHit', who: 'rook', text: 'That is going to bruise.', dir: 'Wincing in pain, breathless, dry.' },
  { id: 'hrtK1', set: 'react', trigger: 'heavyHit', who: 'kite', text: 'I\'ve carried worse.', dir: 'Pained, dry.' },
  { id: 'hrtK2', set: 'react', trigger: 'heavyHit', who: 'kite', text: 'Whose aunt were you?', dir: 'Through gritted teeth, dark and dry.' },
  { id: 'dwnR1', set: 'react', trigger: 'downed', who: 'rook', text: 'Kite. A little help.', dir: 'Weak and breathless, in pain, trying to sound casual.' },
  { id: 'dwnR2', set: 'react', trigger: 'downed', who: 'rook', text: 'Not yet. Not yet.', dir: 'A weak, pained, frightened whisper.' },
  { id: 'dwnK1', set: 'react', trigger: 'downed', who: 'kite', text: 'Rook. Rook, I am down.', dir: 'Weak, breathless, frightened, in pain.' },
  { id: 'dwnK2', set: 'react', trigger: 'downed', who: 'kite', text: 'Don\'t you dare leave me here.', dir: 'A pained, fierce whisper, frightened underneath.' },
  // Her, when he goes down. A trigger of its own, because 'downed' is what the one going down says.
  { id: 'dwnK3', set: 'react', trigger: 'rookDown', who: 'kite', text: 'Rook! Rook, get up!', dir: 'Shouting, desperate panic, voice cracking.' },
  { id: 'revR1', set: 'react', trigger: 'revive', who: 'rook', text: 'Up. I\'m not carrying you.', dir: 'Relieved and out of breath, hiding it behind a joke.' },
  { id: 'revR2', set: 'react', trigger: 'revive', who: 'rook', text: 'Breathe. Now get up.', dir: 'Urgent, gentle, scared, quiet.' },
  { id: 'revK1', set: 'react', trigger: 'revive', who: 'kite', text: 'Up. Come on, up.', dir: 'Urgent, worried and gentle, out of breath.' },
  { id: 'revK2', set: 'react', trigger: 'revive', who: 'kite', text: 'Not you too. On your feet.', dir: 'Frightened, her voice shaking, then firm.' },
  { id: 'ctcR1', set: 'react', trigger: 'catch', who: 'rook', text: 'Got you.', dir: 'Quick and relieved, a little breathless.' },
  { id: 'ctcR2', set: 'react', trigger: 'catch', who: 'rook', text: 'You are heavier than you look.', dir: 'Straining and breathless, teasing.' },
  { id: 'ctcK1', set: 'react', trigger: 'catch', who: 'kite', text: 'Got you!', dir: 'Sharp effort, relieved, breathless.' },
  { id: 'ctcK2', set: 'react', trigger: 'catch', who: 'kite', text: 'That is one you owe me.', dir: 'Breathless and dry, relieved.' },
  { id: 'falR1', set: 'react', trigger: 'fall', who: 'rook', text: 'The scenic way down.', dir: 'Winded and deadpan, annoyed at himself.' },
  { id: 'falR2', set: 'react', trigger: 'fall', who: 'rook', text: 'Still here. Somehow.', dir: 'Winded, groaning, dry.' },
  { id: 'falK1', set: 'react', trigger: 'fall', who: 'kite', text: 'Don\'t say anything.', dir: 'Winded and embarrassed, annoyed.' },
  { id: 'falK2', set: 'react', trigger: 'fall', who: 'kite', text: 'That was a long way.', dir: 'Groaning, shaken, breathless.' },
  { id: 'bonR1', set: 'react', trigger: 'bones', who: 'rook', text: 'Nearly out of bones.', dir: 'Tense and quiet, worried.' },
  { id: 'bonR2', set: 'react', trigger: 'bones', who: 'rook', text: 'I need more dead things.', dir: 'Dry, tense, tired of hearing himself say it.' },
  { id: 'bonK1', set: 'react', trigger: 'bones', who: 'kite', text: 'I\'m almost out of bones.', dir: 'Tense, a little worried.' },
  { id: 'bonK2', set: 'react', trigger: 'bones', who: 'kite', text: 'Nearly out of family.', dir: 'Dry, tight with tension.' },
  { id: 'rdeR1', set: 'react', trigger: 'dragon', who: 'rook', text: 'I\'m on it. Sorry, Grandad.', dir: 'Terrified and breathless, nervous dark humor, the wind in his face.' },
  { id: 'rdeK1', set: 'react', trigger: 'dragon', who: 'kite', text: 'Hello, great-grandmother. Hold still.', dir: 'Breathless and fierce, a grim smile, excited.' },
  { id: 'thrR1', set: 'react', trigger: 'thrown', who: 'rook', text: 'It threw me!', dir: 'A startled, angry shout, clearly spoken.' },
  { id: 'thrR2', set: 'react', trigger: 'thrown', who: 'rook', text: 'Fair enough, Grandad.', dir: 'Winded, deadpan.' },
  { id: 'thrK1', set: 'react', trigger: 'thrown', who: 'kite', text: 'Great-grandmother says no.', dir: 'Winded, furious, dry.' },
  { id: 'thrK2', set: 'react', trigger: 'thrown', who: 'kite', text: 'Right. Again.', dir: 'Winded, annoyed, determined.' },
  { id: 'plaR1', set: 'react', trigger: 'plate', who: 'rook', text: 'It felt that!', dir: 'A triumphant shout, out of breath.' },
  { id: 'plaR2', set: 'react', trigger: 'plate', who: 'rook', text: 'That one was ours.', dir: 'Fierce and breathless, grief and triumph at once.' },
  { id: 'plaK1', set: 'react', trigger: 'plate', who: 'kite', text: 'It felt that!', dir: 'A fierce, excited shout.' },
  { id: 'plaK2', set: 'react', trigger: 'plate', who: 'kite', text: 'One more up!', dir: 'Fierce, excited.' },
];

// Which lines play, in order, when the story reaches a moment.
export const SCENES = {
  'enter:0': ['s0e1', 's0e2'],
  'lantern:0': ['s0l1', 's0l2'],
  'enter:1': ['s1e1', 's1e2'],
  'lantern:1': ['s1l1', 's1l2', 's1l3', 's1l0'], // he answers her, then she says the words to the wall
  'enter:2': ['s2e1', 's2e2'],
  'lantern:2': ['s2l1', 's2l2', 's2l3'],
  'enter:3': ['s3e1', 's3e2', 's3e3'],
  'lantern:3': ['s3l1', 's3l2'],
  'enter:4': ['s4e1', 's4e2'],
  'lantern:4': ['s4l1', 's4l2'],
  'coilRise': ['cr1', 'cr2', 'cr3'],
  'lastPlate': ['cp1', 'cp2'],
  'coilDead': ['cd1', 'cd2'],
  'ending': ['en1', 'en2', 'en3', 'enA', 'en4', 'en5', 'en6', 'en7'], // film 5b: ending.js keeps their time
};

export const OPENING = ['op1', 'op2', 'op3', 'op4', 'op5'];

// The one source of words: whatever is on screen for a voiced line comes from here.
const TEXT = new Map(LINES.map((l) => [l.id, l.text]));
export const lineText = (id) => TEXT.get(id) ?? '';
