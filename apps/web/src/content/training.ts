import type { Config } from '@opc/config'
import { formatCents } from '@opc/core'

/**
 * Walker training (G5, WP-3.14, W-13). The modules and the 12-question quiz. Numbers come from config so the
 * training always matches the live rules. Bump TRAINING_CONTENT_VERSION together with config training.version:
 * a higher version re-locks the board until each walker passes again.
 *
 * The answer key stays on the server. Pages get `publicQuiz()`, which has no answers.
 */
export const TRAINING_CONTENT_VERSION = 1

/** Minutes to wait before taking the quiz again after a fail. */
export const RETAKE_WAIT_MINUTES = 10

export type TrainingModule = { key: string; title: string; summary: string; sections: { heading: string; body: string[] }[] }

export function trainingModules(cfg: Config): TrainingModule[] {
  const p = cfg.penalties
  return [
    {
      key: 'using-the-app',
      title: 'Using the app',
      summary: 'How the open board, claiming, releasing and your schedule work.',
      sections: [
        {
          heading: 'The open board',
          body: [
            'Open walks show their total pay and hourly rate. Pay can rise as the start time gets closer.',
            'You see the area and the distance, never the street address. The address and home access show once you claim.',
            'Passing on a walk costs nothing. Take the walks that suit you.',
          ],
        },
        {
          heading: 'Claiming',
          body: [
            'The first walker to claim a walk gets it. Your pay locks the moment you claim and never goes down.',
            'You cannot claim two walks that overlap, or a walk outside your dog limits.',
          ],
        },
        {
          heading: 'Releasing a walk',
          body: [
            `Release a walk ${p.lateCancelHours} or more hours ahead at no cost.`,
            `Releasing under ${p.lateCancelHours} hours costs ${formatCents(p.lateCancelCents)} and one strike. Both are removed if another walker takes the walk at least ${p.waiverHoursBeforeStart} hours before it starts.`,
            `Not arriving within ${p.noShowGraceMinutes} minutes of the start is a no-show. It costs ${formatCents(p.noShowCents)} and one strike.`,
            `${p.strikesToDeactivate} strikes within ${p.strikeWindowDays} days closes your account for good.`,
          ],
        },
      ],
    },
    {
      key: 'walk-steps',
      title: 'Arrival to drop-off',
      summary: 'The steps of every walk and the updates owners wait for.',
      sections: [
        {
          heading: 'Arrive and pick up',
          body: [
            'Tap Arrived when you reach the home. The app checks you are at the right address.',
            'Check the dog matches its profile photo before you leave. Never take a dog that does not match.',
          ],
        },
        {
          heading: 'Halfway and drop-off',
          body: [
            'At the halfway point, send a photo and a short note. Owners love these.',
            'At drop-off, send a photo, a note, and an honest rating of the dog. The walk is complete only after this.',
            'Leave the home as you found it: water bowl filled, leash where it lives, door locked.',
          ],
        },
      ],
    },
    {
      key: 'photos',
      title: 'Photo standards',
      summary: 'What to photograph and what never to photograph.',
      sections: [
        {
          heading: 'Good photos',
          body: [
            'Photograph the dog and the walk: a happy face, a sniff in the grass, the trail ahead.',
            'Never photograph the inside of a home past the doorway, other people, or any key, lockbox or code.',
          ],
        },
      ],
    },
    {
      key: 'handling',
      title: 'Handling basics',
      summary: 'Collars, leashes and other dogs.',
      sections: [
        {
          heading: 'Before you step out',
          body: [
            'Check the collar or harness is snug. Two fingers should fit under it, no more.',
            'The leash stays on and in your hand for the whole walk. No off-leash time, ever.',
          ],
        },
        {
          heading: 'Around other dogs',
          body: [
            'No dog parks unless the owner has said yes in the dog profile.',
            'On a solo walk, the dog does not greet other dogs. Cross the street or wait for them to pass.',
          ],
        },
      ],
    },
    {
      key: 'home-access',
      title: 'Home access and security',
      summary: 'Keeping keys and codes safe.',
      sections: [
        {
          heading: 'Codes and keys',
          body: [
            'Never share, write down or photograph a door code, key spot or lockbox.',
            'Lock up when you leave and check the door twice.',
            'Lost your phone, or think a code got out? Report it right away so the owner can change it.',
          ],
        },
      ],
    },
    {
      key: 'emergencies',
      title: 'Emergencies',
      summary: 'What to do when something goes wrong.',
      sections: [
        {
          heading: 'People first',
          body: [
            'If a person is in danger, call 911 first. Then report it in the app.',
            'If the dog is hurt or ill, stop, keep it calm and safe, and tap Report a problem. We call the owner.',
          ],
        },
        {
          heading: 'Loose dog',
          body: [
            'Stay where you last saw the dog and report it at once. Keep searching nearby. We tell the owner and help search.',
          ],
        },
        {
          heading: 'Bites, damage and unsafe places',
          body: [
            'After a bite, separate the dogs safely, get help if anyone is hurt, photograph the scene, and report.',
            'If a place feels unsafe, leave. Call 911 if you need to, then report.',
          ],
        },
      ],
    },
    {
      key: 'weather',
      title: 'Weather',
      summary: 'Weather holds and the banner in the app.',
      sections: [
        {
          heading: 'Weather holds',
          body: [
            'When the weather is dangerous we declare a weather hold. Walks in the hold are cancelled and the banner shows in the app.',
            'During a hold you can release any walk inside it at no cost and with no strike.',
          ],
        },
      ],
    },
    {
      key: 'ratings',
      title: 'Honest dog ratings',
      summary: 'Why your rating of each dog matters.',
      sections: [
        {
          heading: 'Rate what you saw',
          body: [
            'Rate every dog honestly from 1 to 5 and add a short note. The next walker reads it.',
            'Dogs with lower ratings pay more, so an honest rating helps the next walker too.',
          ],
        },
      ],
    },
    {
      key: 'conduct',
      title: 'Conduct',
      summary: 'Staying professional with owners and online.',
      sections: [
        {
          heading: 'Keep it in the app',
          body: [
            'Talk with owners only through the app. Do not ask for their number or meet them for walks outside the app.',
            'Do not post dogs on social media unless the owner has said yes.',
          ],
        },
      ],
    },
  ]
}

export type QuizQuestion = { id: string; module: string; prompt: string; options: string[]; answer: number }

export function quizQuestions(cfg: Config): QuizQuestion[] {
  const p = cfg.penalties
  return [
    {
      id: 'q1',
      module: 'using-the-app',
      prompt: `You release a walk that starts in ${p.lateCancelHours + 6} hours. What does it cost?`,
      options: ['Nothing', `${formatCents(p.lateCancelCents)} and a strike`, 'A strike only'],
      answer: 0,
    },
    {
      id: 'q2',
      module: 'using-the-app',
      prompt: 'You release a walk that starts in 10 hours. What happens?',
      options: ['Nothing', `${formatCents(p.lateCancelCents)} and a strike, removed if another walker takes it early enough`, 'Your account closes'],
      answer: 1,
    },
    {
      id: 'q3',
      module: 'using-the-app',
      prompt: 'When does your pay for a walk lock?',
      options: ['When the walk ends', 'The moment you claim it', 'The night before'],
      answer: 1,
    },
    {
      id: 'q4',
      module: 'using-the-app',
      prompt: `How many strikes within ${p.strikeWindowDays} days close your account?`,
      options: ['1', String(p.strikesToDeactivate), '10'],
      answer: 1,
    },
    {
      id: 'q5',
      module: 'walk-steps',
      prompt: 'The dog at the door does not match the profile photo. What do you do?',
      options: ['Walk it anyway', 'Do not take it, and report it in the app', 'Ask a neighbor'],
      answer: 1,
    },
    {
      id: 'q6',
      module: 'walk-steps',
      prompt: 'When is a walk complete?',
      options: ['When you leave the home', 'After the drop-off photo, note and dog rating', 'When the timer ends'],
      answer: 1,
    },
    {
      id: 'q7',
      module: 'photos',
      prompt: 'Which photo is fine to send?',
      options: ['The lockbox so the owner knows you used it', 'The dog sniffing the grass', 'The kitchen to show it is tidy'],
      answer: 1,
    },
    {
      id: 'q8',
      module: 'handling',
      prompt: 'The park is empty and the dog loves to run. Can you let it off the leash?',
      options: ['Yes, if the park is empty', 'Never', 'Only for a minute'],
      answer: 1,
    },
    {
      id: 'q9',
      module: 'handling',
      prompt: 'Another dog walks toward you on a solo walk. What do you do?',
      options: ['Let them say hello', 'Cross the street or wait for them to pass', 'Pick up the dog'],
      answer: 1,
    },
    {
      id: 'q10',
      module: 'home-access',
      prompt: 'You lost your phone after a walk. What now?',
      options: ['Wait and see if it turns up', 'Report it right away so the owner can change the code', 'Tell the owner next week'],
      answer: 1,
    },
    {
      id: 'q11',
      module: 'emergencies',
      prompt: 'A person is hurt during a walk. What comes first?',
      options: ['Call 911', 'Finish the walk', 'Send the halfway photo'],
      answer: 0,
    },
    {
      id: 'q12',
      module: 'conduct',
      prompt: 'An owner asks for your phone number to book walks directly. What do you say?',
      options: ['Share it', 'Keep everything in the app', 'Give a friend’s number'],
      answer: 1,
    },
  ]
}

/** The quiz as the page sees it: no answer key. */
export function publicQuiz(cfg: Config) {
  return quizQuestions(cfg).map(({ id, prompt, options }) => ({ id, prompt, options }))
}

export type QuizGrade = { correct: number; total: number; scorePct: number; passed: boolean; wrong: string[] }

/** Grade answers ({ q1: 0, ... }); an unanswered question counts as wrong. */
export function gradeQuiz(answers: Record<string, number | undefined>, cfg: Config): QuizGrade {
  const qs = quizQuestions(cfg)
  const wrong = qs.filter((q) => answers[q.id] !== q.answer).map((q) => q.id)
  const correct = qs.length - wrong.length
  const scorePct = Math.floor((correct * 100) / qs.length)
  return { correct, total: qs.length, scorePct, passed: scorePct >= cfg.training.passPct, wrong }
}
