import Link from 'next/link';
import { Map as MapIcon } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { ItineraryPreview } from '@/features/itineraries/itinerary-preview';
import { Comments } from './comments';
import { formatDate, paragraphs, plural } from './format';
import { LikeButton } from './like-button';
import { OwnerActions, ReportPost } from './owner-actions';
import { AuthorName } from './post-card';
import { TagList } from './tag-list';
import type { PostDetail } from './types';

export const isPublicPost = (post: PostDetail) => post.status === 'PUBLISHED' && !post.isHidden;

/**
 * The post itself, shared by the ISR page (/blog/[id], anonymous data, published posts only) and the dynamic
 * author preview (/blog/[id]/preview, the viewer's own data: drafts, hidden posts). Viewer-specific parts
 * (like state, owner actions, comment actions) are Client Components that read the session in the browser.
 */
export function PostArticle({ post }: { post: PostDetail }) {
  const open = isPublicPost(post);
  // A post moved back to drafts keeps its first publishedAt; it is only "Published" while it is.
  const published = post.status === 'PUBLISHED' && !!post.publishedAt;
  const date = published ? post.publishedAt! : post.createdAt;

  return (
    <article className="mx-auto grid w-full min-w-0 max-w-3xl gap-8">
      <div><Link href="/blog" className="text-sm">All stories</Link></div>

      <header className="grid min-w-0 gap-4">
        {(post.status === 'DRAFT' || post.isHidden) && (
          <div className="flex flex-wrap gap-2">
            {post.status === 'DRAFT' && <Badge tone="warning">Draft: only you can see it</Badge>}
            {post.isHidden && <Badge tone="danger">Hidden by a moderator: only the author and admins can see it</Badge>}
          </div>
        )}
        <h1 className="m-0 wrap-anywhere">{post.title}</h1>
        <p className="m-0 text-muted wrap-anywhere">
          By <AuthorName author={post.author} /> · {published ? 'Published' : 'Created'} <time dateTime={date}>{formatDate(date)}</time>
        </p>
        <TagList tags={post.tags} />
        <OwnerActions postId={post.postId} authorId={post.author.userId} title={post.title} />
      </header>

      {post.images.length > 0 && (
        <ul aria-label="Photos" className="m-0 grid list-none grid-cols-1 gap-3 p-0 sm:grid-cols-2">
          {post.images.map((image, index) => (
            <li key={image.imageId} className={`overflow-hidden rounded-card border border-border bg-canvas ${index === 0 && post.images.length % 2 === 1 ? 'sm:col-span-2' : ''}`}>
              {/* eslint-disable-next-line @next/next/no-img-element -- served by our own API with the post's visibility, not optimizable */}
              <img src={image.url} alt={`Photo ${index + 1} of ${post.images.length} from “${post.title}”`} className="aspect-[4/3] size-full object-cover" loading={index === 0 ? 'eager' : 'lazy'} />
            </li>
          ))}
        </ul>
      )}

      {/* A narrow reading measure (about 65 characters) for the story text. */}
      <div className="grid min-w-0 max-w-[65ch] gap-4 text-lg leading-relaxed">
        {paragraphs(post.content).map((paragraph, index) => <p key={index} className="m-0 whitespace-pre-line wrap-anywhere">{paragraph}</p>)}
      </div>

      {/* BLG-13: Kiki's shared preview. The API sends null when there is none or it is no longer public. */}
      {post.itinerary && (
        <aside aria-labelledby="attached-itinerary" className="grid min-w-0 gap-2">
          <h2 id="attached-itinerary" className="m-0 inline-flex items-center gap-2 text-sm font-semibold text-muted"><MapIcon size={16} aria-hidden="true" />Attached itinerary</h2>
          <ItineraryPreview itinerary={post.itinerary} />
        </aside>
      )}

      <div className="flex flex-wrap items-center justify-between gap-4 border-y border-border py-4">
        {open
          ? <LikeButton postId={post.postId} initialLiked={post.likedByMe} initialCount={post.likesCount} />
          : <span className="text-sm text-muted">{plural(post.likesCount, 'like')}. Likes open once the post is published.</span>}
        {open && <ReportPost postId={post.postId} authorId={post.author.userId} />}
      </div>

      <Comments postId={post.postId} initialPage={post.comments} open={open} />
    </article>
  );
}
