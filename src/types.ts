// Dates are stored as 'YYYY-MM-DD' strings (day resolution, no time zone surprises).
export type ISODate = string;

export interface LabeledValue {
  id: string;
  label: string;
  value: string;
}

export type PreviousNameKind = 'birth' | 'married' | 'legal' | 'other';

export interface PreviousName {
  id: string;
  kind: PreviousNameKind;
  firstName: string; // '' = same first name as now
  /** set when the middle name was different then (blank = not recorded) */
  middleName?: string;
  lastName: string;
  /** when they stopped using it (a wedding, a court order…) */
  until?: ISODate;
  untilPrecision?: DatePrecision;
  /** used for search and duplicate checks but never shown (e.g. a name someone no longer wants used) */
  private?: boolean;
}

export interface Attachment {
  id: string;
  name: string;
  type: string;
  size: number;
  dataUrl: string;
  addedAt: string;
}

export type PersonKind = 'person' | 'pet';

/** How precisely a date is known. 'year' = 2007, 'month' = June 2007, 'day' = exact. */
export type DatePrecision = 'day' | 'month' | 'year';

export interface Person {
  id: string;
  kind: PersonKind;
  /** person / pet was chosen by hand: a Pet link doesn't change it */
  kindSetByHand?: boolean;
  /** she / he / other / not set picked on the profile: link words don't change it (v3.15) */
  genderSetByHand?: boolean;
  species: string; // pets: Dog, Cat…
  /** pets: Yorkshire terrier, Maine coon… */
  breed?: string;
  title: string; // Mr., Mrs., Dr., Professor…
  /** she / he, when set: picks Sister vs Brother, Mother vs Father in suggestions and the tree */
  gender?: 'f' | 'm' | 'x';
  suffix: string; // Jr., III…
  /** false = known of but not met in person yet (e.g. a friend's spouse) */
  met: boolean;
  firstName: string;
  middleName: string;
  lastName: string;
  /** legacy single "maiden / former name"; moved into previousNames on load (v5) */
  formerName: string;
  /** names this person used before: birth / maiden name, earlier married names, a legal change… */
  previousNames: PreviousName[];
  nickname: string;
  photo: string; // data URL, downscaled
  /** more photos (data URLs) besides the main one: kept from an import, or added in the photo viewer */
  photos?: string[];
  phones: LabeledValue[];
  emails: LabeledValue[];
  addresses: LabeledValue[];
  birthday: ISODate; // '' if unknown; '--MM-DD' when year unknown
  /** only the year ("2005", stored as 2005-01-01) or year and month ("Jun 2005", stored as 2005-06-01) is known */
  birthdayPrecision?: 'year' | 'month';
  /** the birthday is an estimate ("~2005") */
  birthdayApprox?: boolean;
  placeMet: string;
  favorites: LabeledValue[];
  /** social media profiles and other web links (label = site name) */
  links: LabeledValue[];
  customFields: LabeledValue[];
  attachments: Attachment[];
  notes: string;
  listIds: string[];
  /** remind me to reach out every N days (unset = no reminders, e.g. acquaintances) */
  keepInTouch?: number;
  /** when the reminder was switched on (reminders count from here, not from when the entry was added) */
  keepInTouchSince?: ISODate;
  /** cities from their addresses already offered for the timeline ("Duluth, MN"), so we don't ask twice */
  askedPlaces?: string[];
  /** position among siblings, 1 = oldest; for when birthdays aren't known */
  birthOrder?: number;
  createdAt: string; // ISO timestamp
  updatedAt: string; // ISO timestamp
}

/** "to is from's <type>"  e.g. from = John Smith, to = Jane, type = Daughter. */
export interface Relationship {
  id: string;
  fromId: string;
  toId: string;
  type: string;
  /** both directions of one link share a pairId and are deleted together */
  pairId: string;
  createdAt: string;
  /** when the relationship began / ended (married 2005, adopted 2019…); shared by both directions */
  start?: ISODate;
  end?: ISODate | 'present' | '';
  startPrecision?: DatePrecision;
  endPrecision?: DatePrecision;
  approx?: boolean;
}

export interface RelationshipType {
  name: string;
  inverse: string; // what the other person is called from the other side
  family: boolean; // used to build family views
  /** family by choice, not by blood or marriage (godchild, mentee…): shown in the family view
   *  in their generation, off to the side and without a line; their own relatives aren't pulled in */
  chosen?: boolean;
  generation: number; // -1 = the other person is one generation older, +1 younger, 0 same
}

export interface Tag {
  id: string;
  name: string;
  color: string;
  /** the tag category (a Lane of kind 'tags') it belongs to; unset = "Other tags" */
  categoryId?: string;
}

export interface Place {
  id: string;
  name: string;
  /** what kind of place or group: School, Workplace, Church, Club, Team… (from the editable list) */
  type?: string;
  /** a place it's part of: a school in a city, an office of a company */
  parentId?: string;
  note?: string;
  /** street address (any place) */
  address?: string;
  /** state / province / region and country — mostly for cities ("Duluth" · "MN" · "USA") */
  region?: string;
  country?: string;
  updatedAt?: string;
}

export interface NamedList {
  id: string;
  name: string;
}

/**
 * 'people' = the Relationships lane, drawn from links (it has no timeline items of its own).
 * 'tags' = the built-in "Tags" lane (tags with no category) or a **tag category** the user made
 * (Employment, Schools…): tags in a category are drawn in that category's lane.
 * 'custom' = free-text lanes from before v6, turned into tag categories on load.
 */
export type LaneKind = 'events' | 'tags' | 'locations' | 'people' | 'custom';

export interface Lane {
  id: string;
  name: string;
  kind: LaneKind;
  builtIn: boolean;
  /** set = a lane on this one contact's timeline only; unset = on everyone's */
  personId?: string;
  /** contacts this shared lane is removed from */
  hiddenFor?: string[];
}

export interface TimelineItem {
  id: string;
  personId: string;
  laneId: string;
  start: ISODate;
  /** '' = a single day; 'present' = still ongoing; otherwise an end date */
  end: ISODate | 'present' | '';
  tagId?: string; // tags lane
  placeId?: string; // locations lane
  eventType?: string; // events lane
  text?: string; // custom lanes / extra label
  note: string;
  /** no longer used (round 3: a tag with dates is always on the timeline); cleared on load */
  hidden?: boolean;
  startPrecision?: DatePrecision;
  endPrecision?: DatePrecision;
  /** dates are a guess ("about 2007") */
  approx?: boolean;
  /** life events: the other person involved (who they married, the child born…) */
  withId?: string;
  /** locations: what they were there — Student, Teacher, Employee, Member… */
  role?: string;
  /** locations (schools): the class they belonged to, as a year ("2013" = Class of 2013) */
  cohort?: string;
  /** a word marking how time in a circle ended ("Graduated", "Retired", "Left"), drawn at the bar's end (v3.15) */
  endLabel?: string;
}

/** People added in one go: "12 from contacts.vcf", "5 in the grid". */
export interface Batch { id: string; at: string; source: 'import' | 'grid'; label: string; personIds: string[] }

/** A deleted person kept for a while (with their timeline and links) so they can be restored. */
export interface TrashEntry {
  id: string;
  person: Person;
  timeline: TimelineItem[];
  relationships: Relationship[];
  lanes: Lane[];
  deletedAt: string; // ISO timestamp
}

export interface Database {
  version: 6;
  /** the entry that represents the app's user */
  selfId: string;
  people: Person[];
  relationships: Relationship[];
  tags: Tag[];
  places: Place[];
  lists: NamedList[];
  lanes: Lane[];
  eventTypes: string[];
  /** the master list of favorite kinds (Music, Books, Food…), offered on every contact */
  favoriteTypes: string[];
  relationshipTypes: RelationshipType[];
  /** kinds of places and groups offered on place pages (School, Workplace…, and your own) */
  placeTypes?: string[];
  /** tidy-up suggestions the user said no to */
  dismissedTidy?: string[];
  timeline: TimelineItem[];
  /** suggested family links the user said no to ("idA|idB", sorted) */
  dismissedSuggestions?: string[];
  /** custom circle types put in a lane by hand in Tags & types ("hospital" → work), by lower-case type name */
  placeTypeKinds?: Record<string, 'school' | 'work' | 'team' | 'neighborhood' | 'area' | 'group'>;
  /** suggested family links answered "don't know": not asked again, listed to answer later */
  unsureSuggestions?: string[];
  /** id → deletion time; lets two devices merge without bringing deleted records back */
  deleted: Record<string, string>;
  /** deleted people, kept `trashDays` days (default 30) */
  trash?: TrashEntry[];
  trashDays?: number;
  /** groups of people added together (contacts import, the grid), kept a while so you can find them again */
  batches?: Batch[];
  savedAt: string;
}
