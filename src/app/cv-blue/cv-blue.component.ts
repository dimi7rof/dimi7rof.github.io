import {
  ChangeDetectionStrategy,
  Component,
  OnInit,
  inject,
} from '@angular/core';
import { Meta, Title } from '@angular/platform-browser';
import { Router } from '@angular/router';
import { cvData } from '../../assets/cv-data';
import { VisitTrackerService } from '../services/visit-tracker.service';

interface ExperienceItem {
  title: string;
  company: string;
  since?: string;
  duration?: string;
  current?: boolean;
}

interface EducationItem {
  period: string;
  institution: string;
  courses: string[];
}

interface SkillItem {
  name: string;
  level: number;
  logo: string;
}

interface ProjectItem {
  name: string;
  githubUrl: string;
  projectUrl: string;
  status: string;
}

@Component({
  selector: 'app-cv-blue',
  standalone: true,
  templateUrl: './cv-blue.component.html',
  styleUrls: ['./cv-blue.component.css'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CVBlueComponent implements OnInit {
  private readonly router = inject(Router);
  private readonly title = inject(Title);
  private readonly meta = inject(Meta);
  private readonly tracker = inject(VisitTrackerService);

  readonly profile = cvData.profile;
  readonly experience: ExperienceItem[] = cvData.experience;
  readonly education: EducationItem[] = cvData.education;
  readonly skills: SkillItem[] = [...cvData.skills].sort(
    (a, b) => b.level - a.level,
  );
  readonly projects: ProjectItem[] = cvData.projects;

  readonly currentRole = this.experience.find((job) => job.current);

  ngOnInit(): void {
    this.title.setTitle(`${this.profile.name} — ${this.profile.role}`);
    this.meta.updateTag({
      name: 'description',
      content: this.profile.summary,
    });
    this.meta.updateTag({
      property: 'og:title',
      content: `${this.profile.name} — ${this.profile.role}`,
    });
    this.meta.updateTag({
      property: 'og:description',
      content: this.profile.summary,
    });
    this.meta.updateTag({ property: 'og:type', content: 'profile' });
    this.tracker.track('cv-blue');
  }

  /** Kept for the existing navigation flow to the green CV. */
  navigateBack(): void {
    this.router.navigate(['/cv-green']);
  }

  printCv(): void {
    window.print();
  }

  getExperienceDuration(exp: ExperienceItem): string {
    if (exp.current) return exp.since ? `${exp.since} — Present` : 'Present';
    return exp.duration ?? '';
  }
}
