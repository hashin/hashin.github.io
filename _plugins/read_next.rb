# Picks the posts listed under "Read next" (see _layouts/post.html).
#
# Order of preference: same language (Malayalam or not), then shared tags, with
# rare tags counting for more than common ones like "philosophy", then the
# closest publication date, so old posts keep getting surfaced too.
module ReadNext
  COUNT = 3

  def self.tags_of(post)
    (Array(post.data["tags"]) + Array(post.data["categories"]))
      .map { |t| t.to_s.downcase.sub(/\Amalayalam-1\z/, "malayalam") }
      .uniq
  end

  def self.assign(posts)
    # Pairs, not a hash keyed by post: setting post.data must not affect lookup.
    entries = posts.map { |p| [p, tags_of(p)] }
    freq = Hash.new(0)
    entries.each { |_, tags| tags.each { |t| freq[t] += 1 } }
    weight = freq.map { |t, n| [t, Math.log(posts.size.to_f / n)] }.to_h

    entries.each do |post, mine|
      others = entries.reject { |other, _| other.equal?(post) }
      picks = others.min_by(COUNT) do |other, theirs|
        [
          mine.include?("malayalam") == theirs.include?("malayalam") ? 0 : 1,
          -(mine & theirs).sum { |t| weight[t] }.round(6),
          (post.date - other.date).abs
        ]
      end
      post.data["read_next"] = picks.map(&:first)
    end
  end
end

if defined?(Jekyll)
  class ReadNextGenerator < Jekyll::Generator
    def generate(site)
      ReadNext.assign(site.posts.docs)
    end
  end
end
