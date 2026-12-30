import { Component, input } from '@angular/core';

export interface Chip {
  label: string;
  selected: boolean;
  choose: () => void;
}

/** One row of chips that filters what a section shows. */
@Component({
  selector: 'app-chip-group',
  templateUrl: './chip-group.component.html',
  host: { class: 'flex flex-wrap gap-1.5', role: 'group', '[attr.aria-label]': 'name()' },
})
export class ChipGroupComponent {
  name = input.required<string>();
  chips = input.required<Chip[]>();
}
