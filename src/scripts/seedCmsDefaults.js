import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';
import mongoose from 'mongoose';
import { connectDB } from '../config/db.js';
import { CmsSiteSetting } from '../models/CmsSiteSetting.js';
import {
  CmsHeroSlide,
  CmsPromoCard,
  CmsGalleryCategory,
  CmsGalleryItem,
  CmsMou,
  CmsPlacement,
  CmsTeamMember,
  CmsAnnouncement,
} from '../models/CmsModels.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

async function seedIfEmpty(Model, docs) {
  const count = await Model.countDocuments({ isDeleted: false });
  if (count > 0) return 0;
  await Model.insertMany(docs);
  return docs.length;
}

async function seedCmsDefaults() {
  await connectDB();
  const now = new Date();

  // 1. Global Site Settings
  await CmsSiteSetting.findOneAndUpdate(
    { key: 'global' },
    {
      $setOnInsert: {
        key: 'global',
        siteLogoUrl: '/images/newlogo.png',
        faviconUrl: '/favicon.ico',
        phone: '+91 9076760009',
        whatsapp: '+91 9076760009',
        supportEmail: 'support@barrownz.com',
        address: '2/90, Vastu Khand Gomti Nagar Lucknow 226010',
        openingHours: 'Mon - Sat: 9:00 AM - 7:00 PM',
        marqueeNotice:
          'Summer Training 2026 Registration Open • Boost your skills with our expert-led training. Learn fast, grow faster.',
        socials: {
          facebook: 'https://www.facebook.com/barrownzlearning?mibextid=LQQJ4d',
          youtube: 'https://www.youtube.com/@barrownzlearningacademy?sub_confirmation=1',
          instagram: 'https://www.instagram.com/barrownzlearning/',
          linkedin: 'https://www.linkedin.com/company/barrownz-learning/',
        },
        footerAbout:
          "Barrownz Learning Academy is Lucknow's leading ISO 9001:2015 certified practical IT & Digital Marketing training institute.",
        copyrightText: '© 2026 All Rights Reserved - Barrownz Group',
      },
    },
    { upsert: true }
  );

  // 2. Hero Slides
  const heroAdded = await seedIfEmpty(CmsHeroSlide, [
    {
      title: 'MOU & Academic Accreditations',
      subtitle: 'ISO 9001:2015, MSME & Skill India Affiliated Practical IT Training.',
      desktopImageUrl: '/images/Certificate_NGO_img.png',
      altText: 'Barrownz Learning Academy - MOU & Accreditation',
      ctaText: 'Apply for Training',
      ctaUrl: '/RegisterForEnrollment',
      order: 1,
      status: 'PUBLISHED',
      isActive: true,
      publishedAt: now,
    },
    {
      title: 'Skill-Based Campus Seminars',
      subtitle: 'Conducted Across Top Technical Universities & Engineering Colleges.',
      desktopImageUrl: '/images/slide-5.png',
      altText: 'Barrownz Learning Academy - Skill Seminars',
      ctaText: 'Explore Workshops',
      ctaUrl: '/gallery/seminars-events',
      order: 2,
      status: 'PUBLISHED',
      isActive: true,
      publishedAt: now,
    },
    {
      title: 'Live Client Production Projects',
      subtitle: 'Learn Full Stack, Cloud Topologies & Modern Enterprise Frameworks.',
      desktopImageUrl: '/images/slide-2.png',
      altText: 'Barrownz Learning Academy - Live Projects',
      ctaText: 'View Courses',
      ctaUrl: '/mern-full-stack-development-course',
      order: 3,
      status: 'PUBLISHED',
      isActive: true,
      publishedAt: now,
    },
    {
      title: '100% Placement Record',
      subtitle: 'Fast-Track Career Acceleration with Dedicated Corporate Mentorship.',
      desktopImageUrl: '/images/slide-3.jpg',
      altText: 'Barrownz Learning Academy - Job-Oriented Training',
      ctaText: 'View Placements',
      ctaUrl: '/Home/BLAPlacement',
      order: 4,
      status: 'PUBLISHED',
      isActive: true,
      publishedAt: now,
    },
    {
      title: 'Hands-on Technical Coding Labs',
      subtitle: 'Expert 1-on-1 Guidance by Experienced Industry Software Architects.',
      desktopImageUrl: '/images/slide-1.png',
      altText: 'Barrownz Learning Academy - Interactive Labs',
      ctaText: 'Visit Campus Gallery',
      ctaUrl: '/gallery',
      order: 5,
      status: 'PUBLISHED',
      isActive: true,
      publishedAt: now,
    },
    {
      title: 'Interview Prep & HR Evaluations',
      subtitle: 'Comprehensive Resume Building & Technical HR Mock Interview Sessions.',
      desktopImageUrl: '/images/slide-4.jpg',
      altText: 'Barrownz Learning Academy - Mock Interviews',
      ctaText: 'Join Cohort',
      ctaUrl: '/RegisterForEnrollment',
      order: 6,
      status: 'PUBLISHED',
      isActive: true,
      publishedAt: now,
    },
  ]);

  // 3. Home Batch / Course Promo Cards
  const cardsAdded = await seedIfEmpty(CmsPromoCard, [
    {
      title: 'MERN Full Stack Development',
      category: 'Upcoming Batch',
      imageUrl: '/images/batches/mern-full-stack.png',
      duration: 'Starts This Monday',
      mode: 'Classroom / Hybrid',
      seatsLabel: 'Limited (8 Seats Left)',
      badge: 'Most Popular',
      ctaText: 'Enroll Now',
      destinationUrl: '/mern-full-stack-development-course',
      order: 1,
      status: 'PUBLISHED',
      isActive: true,
      publishedAt: now,
    },
    {
      title: 'Python AI & Data Analytics',
      category: 'Upcoming Batch',
      imageUrl: '/images/batches/python-ai-analytics.png',
      duration: 'Starts Next Wednesday',
      mode: 'Live Interactive Lab',
      seatsLabel: '5 Seats Left',
      badge: 'High Demand',
      ctaText: 'Enroll Now',
      destinationUrl: '/data-analytics-course-lucknow',
      order: 2,
      status: 'PUBLISHED',
      isActive: true,
      publishedAt: now,
    },
    {
      title: 'Java Full Stack & Spring Boot',
      category: 'Upcoming Batch',
      imageUrl: '/images/batches/java-spring-boot.png',
      duration: 'Starts Next Monday',
      mode: 'Classroom (Lucknow)',
      seatsLabel: 'Open for Admission',
      badge: 'Enterprise Track',
      ctaText: 'Enroll Now',
      destinationUrl: '/java-development-course-in-lucknow',
      order: 3,
      status: 'PUBLISHED',
      isActive: true,
      publishedAt: now,
    },
    {
      title: 'Digital Marketing & Performance SEO',
      category: 'Upcoming Batch',
      imageUrl: '/images/batches/digital-marketing-seo.png',
      duration: 'Starts This Friday',
      mode: 'Classroom / Live',
      seatsLabel: '6 Seats Left',
      badge: 'Job Ready',
      ctaText: 'Enroll Now',
      destinationUrl: '/digital-marketing-course-in-lucknow',
      order: 4,
      status: 'PUBLISHED',
      isActive: true,
      publishedAt: now,
    },
  ]);

  // 4. Gallery Categories & Items
  const catAdded = await seedIfEmpty(CmsGalleryCategory, [
    { name: 'Classroom Labs', slug: 'classroom-labs', section: 'CAMPUS_LABS', order: 1, status: 'PUBLISHED', isActive: true, publishedAt: now },
    { name: 'Workshops', slug: 'workshops', section: 'CAMPUS_LABS', order: 2, status: 'PUBLISHED', isActive: true, publishedAt: now },
    { name: 'Seminars', slug: 'seminars', section: 'CAMPUS_LABS', order: 3, status: 'PUBLISHED', isActive: true, publishedAt: now },
    { name: 'Certification', slug: 'certification', section: 'CAMPUS_LABS', order: 4, status: 'PUBLISHED', isActive: true, publishedAt: now },
  ]);

  const galleryAdded = await seedIfEmpty(CmsGalleryItem, [
    {
      title: 'Interactive Coding Labs & Web Development',
      categoryName: 'Classroom Labs',
      section: 'CAMPUS_LABS',
      location: 'Gomti Nagar Campus, Lucknow',
      description: 'Students learning live programming, modern web frameworks, and hands-on coding practice.',
      imageUrl: '/images/slide-1.png',
      order: 1,
      status: 'PUBLISHED',
      isActive: true,
      publishedAt: now,
    },
    {
      title: 'Technical Orientation & Industry Mentorship',
      categoryName: 'Workshops',
      section: 'CAMPUS_LABS',
      location: 'Main Auditorium, BLA',
      description: 'Senior tech architects explaining software engineering principles to aspiring developers.',
      imageUrl: '/images/slide-2.png',
      order: 2,
      status: 'PUBLISHED',
      isActive: true,
      publishedAt: now,
    },
    {
      title: 'Live Production Project Lab Deployment',
      categoryName: 'Classroom Labs',
      section: 'CAMPUS_LABS',
      location: 'Engineering Lab 02',
      description: 'Practical hands-on training on enterprise-grade live client application projects.',
      imageUrl: '/images/BLA_2_.webp',
      order: 3,
      status: 'PUBLISHED',
      isActive: true,
      publishedAt: now,
    },
    {
      title: 'Job-Oriented Training & Team Brainstorming',
      categoryName: 'Workshops',
      section: 'CAMPUS_LABS',
      location: 'Collaborative Studio, Lucknow',
      description: 'Career preparation, peer coding reviews, and collaborative problem-solving labs.',
      imageUrl: '/images/BLA_3_.webp',
      order: 4,
      status: 'PUBLISHED',
      isActive: true,
      publishedAt: now,
    },
  ]);

  // 5. MOUs
  const mousAdded = await seedIfEmpty(CmsMou, [
    {
      collegeName: 'Technical Universities & Engineering Colleges',
      partnerType: 'Academic Exchange & Lab Partnerships',
      location: 'Lucknow & Uttar Pradesh',
      mouImageUrl: '/images/slide-5.png',
      description: 'Delivering credit-approved summer internships, hands-on workshop modules, and specialized training programs on campus.',
      order: 1,
      status: 'PUBLISHED',
      isActive: true,
      publishedAt: now,
    },
    {
      collegeName: 'Regional IT Startups & Software Exporters',
      partnerType: 'Direct Corporate Placement Drives',
      location: 'Lucknow / NCR',
      mouImageUrl: '/images/slide-3.jpg',
      description: 'Direct recruitment channels, early talent scouting, and pre-placement interviews for top-performing scholars.',
      order: 2,
      status: 'PUBLISHED',
      isActive: true,
      publishedAt: now,
    },
    {
      collegeName: 'Youth Empowerment Foundations & NGOs',
      partnerType: 'Skill Development CSR Initiatives',
      location: 'Uttar Pradesh',
      mouImageUrl: '/images/Certificate_NGO_img.png',
      description: 'Providing merit-based scholarships, digital literacy, and job-oriented coding tracks to underprivileged youths.',
      order: 3,
      status: 'PUBLISHED',
      isActive: true,
      publishedAt: now,
    },
  ]);

  // 6. Placements
  const placementsAdded = await seedIfEmpty(CmsPlacement, [
    {
      studentName: 'Ayush Srivastava',
      designation: 'Software Developer',
      companyName: 'HCL Tech',
      category: 'Software',
      badge: 'MNC Placement',
      studentPhotoUrl: '/images/placements/ayush-srivastava.jpg',
      order: 1,
      status: 'PUBLISHED',
      isActive: true,
      publishedAt: now,
    },
    {
      studentName: 'Arti Jaiswal',
      designation: 'Support Engineer',
      companyName: 'Amazon',
      category: 'Support',
      badge: 'Global Tech',
      studentPhotoUrl: '/images/placements/arti-jaiswal.jpg',
      order: 2,
      status: 'PUBLISHED',
      isActive: true,
      publishedAt: now,
    },
    {
      studentName: 'Om Shiva Rana',
      designation: 'Software Developer',
      companyName: 'Techvizo, Mumbai',
      category: 'Software',
      badge: 'Metro Placement',
      studentPhotoUrl: '/images/placements/om-shiva-rana.jpg',
      order: 3,
      status: 'PUBLISHED',
      isActive: true,
      publishedAt: now,
    },
    {
      studentName: 'Faizal Khan',
      designation: 'Java Developer',
      companyName: 'Barrownz Pearl Web Pvt.Ltd, Lucknow',
      category: 'Java',
      badge: 'Enterprise Web',
      studentPhotoUrl: '/images/placements/faizal-khan.jpg',
      order: 4,
      status: 'PUBLISHED',
      isActive: true,
      publishedAt: now,
    },
    {
      studentName: 'Anjali Singh',
      designation: 'Web Developer',
      companyName: 'Core Solution, Lucknow',
      category: 'Web',
      badge: 'Full Stack',
      studentPhotoUrl: '',
      order: 5,
      status: 'PUBLISHED',
      isActive: true,
      publishedAt: now,
    },
    {
      studentName: 'Swekchha Singh',
      designation: 'Digital Marketing Executive',
      companyName: 'Digi Explorer, Lucknow',
      category: 'Marketing',
      badge: 'Digital Growth',
      studentPhotoUrl: '',
      order: 6,
      status: 'PUBLISHED',
      isActive: true,
      publishedAt: now,
    },
    {
      studentName: 'Anshika Singh',
      designation: 'Digital Marketing Executive',
      companyName: 'Clear Holidays, Lucknow',
      category: 'Marketing',
      badge: 'Performance Media',
      studentPhotoUrl: '',
      order: 7,
      status: 'PUBLISHED',
      isActive: true,
      publishedAt: now,
    },
    {
      studentName: 'Shalini Singh',
      designation: 'SEO Executive',
      companyName: 'Barrownz Group',
      category: 'Marketing',
      badge: 'Organic Growth',
      studentPhotoUrl: '',
      order: 8,
      status: 'PUBLISHED',
      isActive: true,
      publishedAt: now,
    },
    {
      studentName: 'Aryan Gupta',
      designation: 'Junior Java Developer',
      companyName: 'Barrownz Pearl Web Pvt. Ltd.',
      category: 'Java',
      badge: 'Backend Engineering',
      studentPhotoUrl: '',
      order: 9,
      status: 'PUBLISHED',
      isActive: true,
      publishedAt: now,
    },
    {
      studentName: 'Mohd Anas',
      designation: 'Junior Java Developer',
      companyName: 'Barrownz Pearl Web Pvt. Ltd.',
      category: 'Java',
      badge: 'Backend Engineering',
      studentPhotoUrl: '',
      order: 10,
      status: 'PUBLISHED',
      isActive: true,
      publishedAt: now,
    },
    {
      studentName: 'MOHD ALTAF',
      designation: 'Junior Java Developer',
      companyName: 'Barrownz Pearl Web Pvt. Ltd.',
      category: 'Java',
      badge: 'Application Engineering',
      studentPhotoUrl: '',
      order: 11,
      status: 'PUBLISHED',
      isActive: true,
      publishedAt: now,
    },
    {
      studentName: 'Ritik Kumar Rai',
      designation: 'ASP .Net Developer',
      companyName: 'Barrownz Group',
      category: '.NET',
      badge: 'Enterprise .NET',
      studentPhotoUrl: '',
      order: 12,
      status: 'PUBLISHED',
      isActive: true,
      publishedAt: now,
    },
    {
      studentName: 'Arun Kumar',
      designation: 'Business Development Executive',
      companyName: 'Barrownz Group',
      category: 'Business',
      badge: 'Corporate Sales',
      studentPhotoUrl: '',
      order: 13,
      status: 'PUBLISHED',
      isActive: true,
      publishedAt: now,
    },
    {
      studentName: 'Afjan',
      designation: 'Business Development Intern',
      companyName: 'Jyesta',
      category: 'Business',
      badge: 'Growth Internship',
      studentPhotoUrl: '',
      order: 14,
      status: 'PUBLISHED',
      isActive: true,
      publishedAt: now,
    },
    {
      studentName: 'Alka',
      designation: 'Asp.Net Developer',
      companyName: 'Barrownz Group',
      category: '.NET',
      badge: 'Web Applications',
      studentPhotoUrl: '',
      order: 15,
      status: 'PUBLISHED',
      isActive: true,
      publishedAt: now,
    },
    {
      studentName: 'Arshad',
      designation: 'Junior ASP .Net Developer',
      companyName: 'Barrownz Group',
      category: '.NET',
      badge: 'Software Engineering',
      studentPhotoUrl: '',
      order: 16,
      status: 'PUBLISHED',
      isActive: true,
      publishedAt: now,
    },
    {
      studentName: 'Amit',
      designation: 'Junior Java Developer',
      companyName: 'Barrownz Pearl Web Pvt. Ltd.',
      category: 'Java',
      badge: 'Java Platform',
      studentPhotoUrl: '',
      order: 17,
      status: 'PUBLISHED',
      isActive: true,
      publishedAt: now,
    },
    {
      studentName: 'Man Mohan Pathak',
      designation: 'Junior Java Developer',
      companyName: 'Barrownz Pearl Web Pvt. Ltd.',
      category: 'Java',
      badge: 'Enterprise Java',
      studentPhotoUrl: '',
      order: 18,
      status: 'PUBLISHED',
      isActive: true,
      publishedAt: now,
    },
  ]);

  // 7. Team & Faculty
  const teamAdded = await seedIfEmpty(CmsTeamMember, [
    {
      name: 'Pushpendra Dwivedi',
      designation: 'Managing Director & Chief Mentor',
      profileImageUrl: '/images/pdsir1.png',
      bio: 'Visionary industry leader dedicated to empowering students with real-world technical skills and life-changing career breakthroughs.',
      badge: 'Leadership Spotlight',
      isLeadership: true,
      order: 1,
      status: 'PUBLISHED',
      isActive: true,
      publishedAt: now,
    },
    {
      name: 'Senior Software Architect',
      designation: 'Lead Full Stack & Cloud Mentor',
      profileImageUrl: '/images/slide-2.png',
      experience: '12+ Years',
      bio: '12+ years of enterprise experience in microservices architecture, Node.js, React, Docker, and AWS cloud infrastructures.',
      badge: 'Architecture',
      isLeadership: false,
      order: 2,
      status: 'PUBLISHED',
      isActive: true,
      publishedAt: now,
    },
  ]);

  // 8. Announcements
  const annAdded = await seedIfEmpty(CmsAnnouncement, [
    {
      type: 'MARQUEE',
      title: 'Summer Training 2026 Registration Open • Boost your skills with our expert-led training.',
      ctaText: 'Register Now',
      ctaUrl: '/RegisterForEnrollment',
      order: 1,
      status: 'PUBLISHED',
      isActive: true,
      publishedAt: now,
    },
  ]);

  console.log(
    JSON.stringify({
      heroAdded,
      cardsAdded,
      catAdded,
      galleryAdded,
      mousAdded,
      placementsAdded,
      teamAdded,
      annAdded,
    })
  );
  await mongoose.disconnect();
}

seedCmsDefaults()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('CMS seed failed:', err.message);
    process.exit(1);
  });
