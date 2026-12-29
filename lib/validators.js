'use strict';

const { stripHtml, sanitizeUrl } = require('./security');

const VALID_PUB_STATUS = new Set(['draft', 'published']);
const VALID_PRIORITIES = new Set(['Normal', 'High', 'Urgent']);
const VALID_INQUIRY_STATUS = new Set(['new', 'contacted', 'interview_scheduled', 'admitted', 'declined']);
const VALID_FEE_STATUS = new Set(['paid', 'unpaid', 'overdue']);
const VALID_GENDERS = new Set(['Male', 'Female', 'Other']);

function cleanStr(val, maxLen = 200) {
  return stripHtml(val).slice(0, maxLen);
}

function cleanEmail(val) {
  const s = cleanStr(val, 150).toLowerCase();
  if (!s) return '';
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s) ? s : null;
}

function cleanPhone(val) {
  const s = cleanStr(val, 30);
  if (!s) return '';
  return /^[0-9+\-\s()]{7,25}$/.test(s) ? s : null;
}

function cleanDate(val) {
  const s = cleanStr(val, 20);
  if (!s) return '';
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
}

function cleanNumber(val, min = 0, max = 10000000, fallback = 0) {
  if (val === undefined || val === null || val === '') return fallback;
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n * 100) / 100));
}

function validatePubStatus(val, fallback = 'draft') {
  const s = String(val || fallback).toLowerCase();
  return VALID_PUB_STATUS.has(s) ? s : fallback;
}

function validateNotice(body, isUpdate = false) {
  const title = cleanStr(body.title, 160);
  const content = cleanStr(body.content, 2000);
  if (!isUpdate && (!title || !content)) {
    return { error: 'Title and content are required.' };
  }
  const priority = VALID_PRIORITIES.has(body.priority) ? body.priority : 'Normal';
  const pubDate = body.publishDate ? cleanDate(body.publishDate) : new Date().toISOString().slice(0, 10);
  if (pubDate === null) return { error: 'Invalid publish date format (use YYYY-MM-DD).' };

  return {
    data: {
      title,
      category: cleanStr(body.category || 'General', 60),
      priority,
      publishDate: pubDate,
      targetAudience: cleanStr(body.targetAudience || 'All Parents & Students', 120),
      content,
      image: sanitizeUrl(body.image),
      status: validatePubStatus(body.status, 'draft'),
      updatedAt: new Date().toISOString(),
    },
  };
}

function validateEvent(body) {
  const title = cleanStr(body.title, 160);
  const description = cleanStr(body.description, 2000);
  if (!title) return { error: 'Event title is required.' };
  const eventDate = body.eventDate ? cleanDate(body.eventDate) : new Date().toISOString().slice(0, 10);
  if (eventDate === null) return { error: 'Invalid event date format (use YYYY-MM-DD).' };

  return {
    data: {
      title,
      category: cleanStr(body.category || 'Event', 60),
      eventDate,
      eventTime: cleanStr(body.eventTime || '', 60),
      location: cleanStr(body.location || 'AOK Main Campus, Islamabad', 160),
      description,
      image: sanitizeUrl(body.image),
      status: validatePubStatus(body.status, 'draft'),
      updatedAt: new Date().toISOString(),
    },
  };
}

function validateGalleryItem(body) {
  const title = cleanStr(body.title, 140);
  const image = sanitizeUrl(body.image);
  if (!title) return { error: 'Gallery title is required.' };
  if (!image) return { error: 'A valid image URL or uploaded image is required.' };
  const date = body.date ? cleanDate(body.date) : new Date().toISOString().slice(0, 10);
  if (date === null) return { error: 'Invalid date format (use YYYY-MM-DD).' };

  return {
    data: {
      title,
      category: cleanStr(body.category || 'Campus Life', 60),
      image,
      caption: cleanStr(body.caption || '', 600),
      date,
      status: validatePubStatus(body.status, 'draft'),
      updatedAt: new Date().toISOString(),
    },
  };
}

function validateStaff(body) {
  const name = cleanStr(body.name, 120);
  const designation = cleanStr(body.designation, 120);
  if (!name || !designation) return { error: 'Name and designation are required.' };
  const email = body.email ? cleanEmail(body.email) : '';
  if (email === null) return { error: 'Invalid email address.' };
  const phone = body.phone ? cleanPhone(body.phone) : '';
  if (phone === null) return { error: 'Invalid phone number.' };
  const joiningDate = body.joiningDate ? cleanDate(body.joiningDate) : new Date().toISOString().slice(0, 10);
  if (joiningDate === null) return { error: 'Invalid joining date.' };

  return {
    data: {
      name,
      designation,
      qualification: cleanStr(body.qualification || '', 120),
      department: cleanStr(body.department || 'General', 100),
      phone,
      email,
      bio: cleanStr(body.bio || '', 600),
      photo: sanitizeUrl(body.photo),
      joiningDate,
      status: validatePubStatus(body.status, 'published'),
      updatedAt: new Date().toISOString(),
    },
  };
}

function validateInquiryPublic(body) {
  const parentName = cleanStr(body.parentName || body.name, 120);
  const studentName = cleanStr(body.studentName || 'Not specified', 120);
  const phone = cleanPhone(body.phone);
  const grade = cleanStr(body.grade || 'General Inquiry', 80);
  const message = cleanStr(body.message || '', 1500);

  if (!parentName || parentName.length < 2) return { error: 'Please provide parent/guardian name.' };
  if (!phone) return { error: 'Please provide a valid phone number.' };

  return {
    data: {
      parentName,
      studentName: studentName || 'Not specified',
      phone,
      grade,
      message,
      status: 'new',
      createdAt: new Date().toISOString(),
      notes: 'Submitted via website online inquiry form.',
    },
  };
}

function validateInquiryUpdate(body) {
  const status = VALID_INQUIRY_STATUS.has(body.status) ? body.status : 'new';
  return {
    data: {
      status,
      notes: cleanStr(body.notes || '', 1000),
      updatedAt: new Date().toISOString(),
    },
  };
}

function validateStudent(body) {
  const fullName = cleanStr(body.fullName, 120);
  const fatherName = cleanStr(body.fatherName, 120);
  const phone = cleanPhone(body.phone);
  if (!fullName || !fatherName || !phone) {
    return { error: 'Student name, father name, and valid phone are required.' };
  }
  const dob = body.dob ? cleanDate(body.dob) : '';
  if (dob === null) return { error: 'Invalid date of birth.' };

  return {
    data: {
      rollNo: cleanStr(body.rollNo || '', 40),
      fullName,
      fatherName,
      gender: VALID_GENDERS.has(body.gender) ? body.gender : 'Male',
      grade: cleanStr(body.grade || 'Playgroup', 60),
      section: cleanStr(body.section || 'A', 10),
      dob,
      phone,
      address: cleanStr(body.address || '', 300),
      monthlyFee: cleanNumber(body.monthlyFee, 0, 500000, 1500),
      bloodGroup: cleanStr(body.bloodGroup || 'O+', 10),
      feeStatus: VALID_FEE_STATUS.has(body.feeStatus) ? body.feeStatus : 'unpaid',
      admissionDate: cleanDate(body.admissionDate) || new Date().toISOString().slice(0, 10),
      updatedAt: new Date().toISOString(),
    },
  };
}

function validateFeePayment(body) {
  const studentId = cleanStr(body.studentId, 60);
  const amount = cleanNumber(body.amount, 1, 500000, 0);
  if (!studentId || amount <= 0) {
    return { error: 'Student and a positive payment amount are required.' };
  }
  return {
    data: {
      studentId,
      amount,
      month: cleanStr(body.month || '', 40) || new Date().toLocaleString('en-US', { month: 'long', year: 'numeric' }),
      paymentMethod: cleanStr(body.paymentMethod || 'Cash (School Counter)', 80),
    },
  };
}

function validateWebsiteContent(body) {
  const g = body.general || {};
  const h = body.hero || {};
  const l = body.leadership || {};
  const f = body.fees || {};
  const a = body.about || {};

  const email = g.email ? cleanEmail(g.email) : '';
  if (email === null) return { error: 'Invalid official email address.' };
  const phone = g.phone ? cleanPhone(g.phone) : '';
  if (phone === null) return { error: 'Invalid official phone number.' };
  const whatsapp = cleanStr(g.whatsapp || '', 25).replace(/[^0-9]/g, '');

  return {
    data: {
      general: {
        schoolName: cleanStr(g.schoolName || 'The Ambassadors of Knowledge', 140),
        shortName: cleanStr(g.shortName || 'AOK', 20),
        slogan: cleanStr(g.slogan || '', 160),
        admissionsBadge: cleanStr(g.admissionsBadge || '', 100),
        phone,
        whatsapp,
        email,
        address: cleanStr(g.address || '', 260),
        officeHours: cleanStr(g.officeHours || '', 120),
        sundayStatus: cleanStr(g.sundayStatus || '', 80),
        status: validatePubStatus(g.status, 'published'),
      },
      hero: {
        mottoTag: cleanStr(h.mottoTag || '', 100),
        title: cleanStr(h.title || '', 200),
        description: cleanStr(h.description || '', 800),
        bannerImage: sanitizeUrl(h.bannerImage),
        bannerStatus: validatePubStatus(h.bannerStatus, 'published'),
        announcementText: cleanStr(h.announcementText || '', 300),
        announcementStatus: validatePubStatus(h.announcementStatus, 'published'),
        stat1Title: cleanStr(h.stat1Title || '', 60),
        stat1Desc: cleanStr(h.stat1Desc || '', 100),
        stat2Title: cleanStr(h.stat2Title || '', 60),
        stat2Desc: cleanStr(h.stat2Desc || '', 100),
        stat3Title: cleanStr(h.stat3Title || '', 60),
        stat3Desc: cleanStr(h.stat3Desc || '', 100),
      },
      leadership: {
        name: cleanStr(l.name || '', 120),
        qualification: cleanStr(l.qualification || '', 100),
        role: cleanStr(l.role || '', 100),
        organization: cleanStr(l.organization || '', 160),
        photo: sanitizeUrl(l.photo),
        quote: cleanStr(l.quote || '', 800),
        message: cleanStr(l.message || '', 1500),
      },
      fees: {
        playgroup: cleanNumber(f.playgroup, 0, 500000, 1500),
        nursery: cleanNumber(f.nursery, 0, 500000, 1500),
        prep: cleanNumber(f.prep, 0, 500000, 1500),
        class1: cleanNumber(f.class1, 0, 500000, 1600),
        class2: cleanNumber(f.class2, 0, 500000, 1800),
        class3: cleanNumber(f.class3, 0, 500000, 1800),
        class4: cleanNumber(f.class4, 0, 500000, 1800),
        class5: cleanNumber(f.class5, 0, 500000, 2000),
        class6: cleanNumber(f.class6, 0, 500000, 2200),
        class7: cleanNumber(f.class7, 0, 500000, 2200),
        class8: cleanNumber(f.class8, 0, 500000, 2200),
        pre9: cleanNumber(f.pre9, 0, 500000, 2500),
        class9: cleanNumber(f.class9, 0, 500000, 2500),
        class10: cleanNumber(f.class10, 0, 500000, 2500),
        siblingDiscount: cleanNumber(f.siblingDiscount, 0, 100, 10),
      },
      about: {
        heritageHeadline: cleanStr(a.heritageHeadline || '', 200),
        vision: cleanStr(a.vision || '', 1000),
        mission: cleanStr(a.mission || '', 1000),
        coreValues: cleanStr(a.coreValues || '', 1000),
      },
    },
  };
}

function validateSettings(body) {
  const email = body.email ? cleanEmail(body.email) : '';
  if (email === null) return { error: 'Invalid email address.' };
  const phone = body.phone ? cleanPhone(body.phone) : '';
  if (phone === null) return { error: 'Invalid phone number.' };
  return {
    data: {
      schoolName: cleanStr(body.schoolName || '', 140),
      shortName: cleanStr(body.shortName || 'AOK', 20),
      slogan: cleanStr(body.slogan || '', 160),
      phone,
      email,
      campusAddress: cleanStr(body.campusAddress || '', 260),
      principalName: cleanStr(body.principalName || '', 120),
      principalQualification: cleanStr(body.principalQualification || '', 100),
      academicSession: cleanStr(body.academicSession || '', 40),
      bankName: cleanStr(body.bankName || '', 140),
      accountTitle: cleanStr(body.accountTitle || '', 140),
      accountNumber: cleanStr(body.accountNumber || '', 80),
      challanDueDay: Math.round(cleanNumber(body.challanDueDay, 1, 28, 10)),
      lateFeeFine: cleanNumber(body.lateFeeFine, 0, 100000, 100),
    },
  };
}

module.exports = {
  VALID_PUB_STATUS,
  cleanStr,
  cleanEmail,
  cleanPhone,
  cleanDate,
  cleanNumber,
  validatePubStatus,
  validateNotice,
  validateEvent,
  validateGalleryItem,
  validateStaff,
  validateInquiryPublic,
  validateInquiryUpdate,
  validateStudent,
  validateFeePayment,
  validateWebsiteContent,
  validateSettings,
};
