'use client'

import { Checkbox, Chip, RadioGroup, TextArea, TextField, FieldError } from '@opc/ui'
import { REACTIVE_TO, SIZE_WORDS, sizeClassForWeight } from '@opc/core/schemas'
import {
  LEASH_WORDS,
  REACTIVE_WORDS,
  RECALL_WORDS,
  YNU_WORDS,
  type BasicsForm,
  type BehaviorForm,
  type CareForm,
  type Errors,
  type HealthForm,
} from './forms'

/** Field groups for one dog. Every field has a visible label, and its error sits under it. */

type Props<T> = { value: T; onChange: (patch: Partial<T>) => void; errors?: Errors; idPrefix: string }

const YES_NO = [
  { value: 'yes', label: 'Yes' },
  { value: 'no', label: 'No' },
]
const today = () => new Date().toISOString().slice(0, 10)

export function BasicsFields({ value: v, onChange, errors: e = {}, idPrefix }: Props<BasicsForm>) {
  const size = sizeClassForWeight(Number(v.weightLb))
  return (
    <div className="flex flex-col gap-md">
      <div className="grid gap-md sm:grid-cols-2">
        <TextField id={`${idPrefix}-name`} label="Name" required value={v.name} onChange={(x) => onChange({ name: x.target.value })} error={e.name} />
        <TextField
          id={`${idPrefix}-breed`}
          label="Breed"
          help='Type "mixed" if you are not sure.'
          required
          value={v.breed}
          onChange={(x) => onChange({ breed: x.target.value })}
          error={e.breed}
        />
      </div>
      <RadioGroup
        id={`${idPrefix}-sex`}
        legend="Sex"
        name={`${idPrefix}-sex`}
        required
        value={v.sex}
        onChange={(x) => onChange({ sex: x as BasicsForm['sex'] })}
        options={[
          { value: 'female', label: 'Female' },
          { value: 'male', label: 'Male' },
        ]}
        error={e.sex}
      />
      <RadioGroup
        id={`${idPrefix}-neutered`}
        legend="Spayed or neutered"
        name={`${idPrefix}-neutered`}
        required
        value={v.neutered}
        onChange={(x) => onChange({ neutered: x as BasicsForm['neutered'] })}
        options={YES_NO}
        error={e.neutered}
      />
      <div className="grid gap-md sm:grid-cols-2">
        <TextField
          id={`${idPrefix}-birth`}
          type="date"
          label="Birth date"
          help="A good guess is fine."
          required
          max={today()}
          value={v.birthDate}
          onChange={(x) => onChange({ birthDate: x.target.value })}
          error={e.birthDate}
        />
        <div className="flex flex-col gap-xs">
          <TextField
            id={`${idPrefix}-weight`}
            type="number"
            inputMode="numeric"
            min={1}
            max={250}
            label="Weight in pounds"
            required
            value={v.weightLb}
            onChange={(x) => onChange({ weightLb: x.target.value })}
            error={e.weightLb}
          />
          <p className="text-small text-secondary" aria-live="polite">
            Size: <span className="font-bold text-primary">{size ? SIZE_WORDS[size] : 'shows once you enter a weight'}</span>
          </p>
        </div>
      </div>
      <div className="grid gap-md sm:grid-cols-2">
        <TextField
          id={`${idPrefix}-markings`}
          label="Color and markings"
          help="Helps your walker spot the right dog."
          value={v.colorMarkings}
          onChange={(x) => onChange({ colorMarkings: x.target.value })}
          error={e.colorMarkings}
        />
        <TextField id={`${idPrefix}-chip`} label="Microchip number" help="Optional." value={v.microchip} onChange={(x) => onChange({ microchip: x.target.value })} error={e.microchip} />
      </div>
    </div>
  )
}

export function HealthFields({ value: v, onChange, errors: e = {}, idPrefix }: Props<HealthForm>) {
  return (
    <div className="flex flex-col gap-md">
      <div className="grid gap-md sm:grid-cols-2">
        <TextField id={`${idPrefix}-vet`} label="Vet or clinic" required value={v.vetName} onChange={(x) => onChange({ vetName: x.target.value })} error={e.vetName} />
        <TextField
          id={`${idPrefix}-vetphone`}
          type="tel"
          autoComplete="off"
          label="Vet phone"
          required
          value={v.vetPhone}
          onChange={(x) => onChange({ vetPhone: x.target.value })}
          error={e.vetPhone}
        />
      </div>
      <RadioGroup
        id={`${idPrefix}-vacc`}
        legend="Vaccines are up to date"
        name={`${idPrefix}-vacc`}
        required
        value={v.vaccinesCurrent}
        onChange={(x) => onChange({ vaccinesCurrent: x as HealthForm['vaccinesCurrent'] })}
        options={YES_NO}
        help="Rabies and the usual shots. You can add a copy of the record later from your dog's page."
        error={e.vaccinesCurrent}
      />
      {v.vaccinesCurrent === 'yes' ? (
        <TextField
          id={`${idPrefix}-vaccexp`}
          type="date"
          label="Next vaccine due"
          required
          value={v.vaccineExpiry}
          onChange={(x) => onChange({ vaccineExpiry: x.target.value })}
          error={e.vaccineExpiry}
        />
      ) : null}
      <TextArea id={`${idPrefix}-meds`} rows={2} label="Medications" help="Name, dose and when." value={v.medications} onChange={(x) => onChange({ medications: x.target.value })} error={e.medications} />
      <TextArea id={`${idPrefix}-allergies`} rows={2} label="Allergies" value={v.allergies} onChange={(x) => onChange({ allergies: x.target.value })} error={e.allergies} />
      <TextArea
        id={`${idPrefix}-feeding`}
        rows={2}
        label="Feeding instructions"
        help="Only if your walker should feed your dog."
        value={v.feedingInstructions}
        onChange={(x) => onChange({ feedingInstructions: x.target.value })}
        error={e.feedingInstructions}
      />
      <TextArea
        id={`${idPrefix}-conditions`}
        rows={2}
        label="Health conditions"
        value={v.healthConditions}
        onChange={(x) => onChange({ healthConditions: x.target.value })}
        error={e.healthConditions}
      />
      <TextArea
        id={`${idPrefix}-mobility`}
        rows={2}
        label="Mobility"
        help="Stairs, stiff joints, how far is too far."
        value={v.mobilityNotes}
        onChange={(x) => onChange({ mobilityNotes: x.target.value })}
        error={e.mobilityNotes}
      />
    </div>
  )
}

export function BehaviorFields({ value: v, onChange, errors: e = {}, idPrefix }: Props<BehaviorForm>) {
  const toggle = (k: string, on: boolean) => onChange({ reactiveTo: on ? [...v.reactiveTo, k] : v.reactiveTo.filter((x) => x !== k) })
  const ynu = Object.entries(YNU_WORDS).map(([value, label]) => ({ value, label }))
  return (
    <div className="flex flex-col gap-md">
      <RadioGroup
        id={`${idPrefix}-bite`}
        legend="Has your dog ever bitten a person or a dog?"
        name={`${idPrefix}-bite`}
        required
        value={v.biteHistory}
        onChange={(x) => onChange({ biteHistory: x as BehaviorForm['biteHistory'] })}
        options={YES_NO}
        help="An honest answer helps us plan safe, calm walks."
        error={e.biteHistory}
      />
      {v.biteHistory === 'yes' ? (
        <TextArea
          id={`${idPrefix}-bitedetails`}
          rows={3}
          label="What happened"
          required
          value={v.biteDetails}
          onChange={(x) => onChange({ biteDetails: x.target.value })}
          error={e.biteDetails}
        />
      ) : null}
      <fieldset className="flex flex-col gap-xs">
        <legend className="mb-xs text-body font-bold text-primary">Reacts to</legend>
        <p className="text-small text-secondary">Choose any that apply.</p>
        <div className="flex flex-wrap gap-sm">
          {REACTIVE_TO.map((k) => (
            <Chip key={k} selected={v.reactiveTo.includes(k)} onToggle={(on) => toggle(k, on)}>
              {REACTIVE_WORDS[k]}
            </Chip>
          ))}
        </div>
        {e.reactiveTo ? <FieldError id={`${idPrefix}-reactive-error`}>{e.reactiveTo}</FieldError> : null}
      </fieldset>
      <RadioGroup
        id={`${idPrefix}-leash`}
        legend="On the leash"
        name={`${idPrefix}-leash`}
        required
        value={v.leashBehavior}
        onChange={(x) => onChange({ leashBehavior: x as BehaviorForm['leashBehavior'] })}
        options={Object.entries(LEASH_WORDS).map(([value, label]) => ({ value, label }))}
        error={e.leashBehavior}
      />
      <RadioGroup
        id={`${idPrefix}-recall`}
        legend="When called"
        name={`${idPrefix}-recall`}
        required
        value={v.recall}
        onChange={(x) => onChange({ recall: x as BehaviorForm['recall'] })}
        options={Object.entries(RECALL_WORDS).map(([value, label]) => ({ value, label }))}
        error={e.recall}
      />
      <div className="grid gap-md sm:grid-cols-2">
        <RadioGroup
          id={`${idPrefix}-gooddogs`}
          legend="Good with other dogs"
          name={`${idPrefix}-gooddogs`}
          required
          value={v.goodWithDogs}
          onChange={(x) => onChange({ goodWithDogs: x as BehaviorForm['goodWithDogs'] })}
          options={ynu}
          error={e.goodWithDogs}
        />
        <RadioGroup
          id={`${idPrefix}-goodpeople`}
          legend="Good with people"
          name={`${idPrefix}-goodpeople`}
          required
          value={v.goodWithPeople}
          onChange={(x) => onChange({ goodWithPeople: x as BehaviorForm['goodWithPeople'] })}
          options={ynu}
          error={e.goodWithPeople}
        />
        <RadioGroup
          id={`${idPrefix}-goodkids`}
          legend="Good with kids"
          name={`${idPrefix}-goodkids`}
          required
          value={v.goodWithKids}
          onChange={(x) => onChange({ goodWithKids: x as BehaviorForm['goodWithKids'] })}
          options={ynu}
          error={e.goodWithKids}
        />
      </div>
      <TextArea
        id={`${idPrefix}-fears`}
        rows={2}
        label="Fears and triggers"
        help="Thunder, trucks, men in hats, anything."
        value={v.fearsTriggers}
        onChange={(x) => onChange({ fearsTriggers: x.target.value })}
        error={e.fearsTriggers}
      />
      <TextField
        id={`${idPrefix}-pace`}
        label="Walk pace"
        help="Slow sniffer, steady, or speedy."
        value={v.walkPace}
        onChange={(x) => onChange({ walkPace: x.target.value })}
        error={e.walkPace}
      />
      <div className="flex flex-col gap-xs">
        <Checkbox id={`${idPrefix}-escape`} label="Tries to slip out of doors or the collar" checked={v.escapeRisk} onChange={(x) => onChange({ escapeRisk: x.target.checked })} />
        <Checkbox
          id={`${idPrefix}-eats`}
          label="Eats things off the ground"
          checked={v.eatsThingsOutside}
          onChange={(x) => onChange({ eatsThingsOutside: x.target.checked })}
        />
        <Checkbox id={`${idPrefix}-treats`} label="Treats are fine" checked={v.treatsAllowed} onChange={(x) => onChange({ treatsAllowed: x.target.checked })} />
      </div>
    </div>
  )
}

export function CareFields({ value: v, onChange, errors: e = {}, idPrefix }: Props<CareForm>) {
  return (
    <div className="flex flex-col gap-md">
      <TextArea
        id={`${idPrefix}-potty`}
        rows={2}
        label="Potty notes"
        help="Favorite spots, how long it takes."
        value={v.pottyNotes}
        onChange={(x) => onChange({ pottyNotes: x.target.value })}
        error={e.pottyNotes}
      />
      <TextArea
        id={`${idPrefix}-special`}
        rows={3}
        label="Special instructions"
        help="Anything else your walker should know. Never put door codes here."
        value={v.specialInstructions}
        onChange={(x) => onChange({ specialInstructions: x.target.value })}
        error={e.specialInstructions}
      />
    </div>
  )
}
