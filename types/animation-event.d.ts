// The animation that an event of it is about, which TypeScript's DOM types do not know yet: in Chrome from 151 on, none before.
interface AnimationEvent {
  readonly animation?: Animation | null;
}
